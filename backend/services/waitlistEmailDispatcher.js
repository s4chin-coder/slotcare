// Responsibility: Dispatch due PENDING WAITLIST_OFFERED notifications via an injectable emailSender outside DB transactions.
// Input/Output: ({ now, emailSender, frontendBaseUrl, maxAttempts, retryBaseSeconds, batchSize, leaseMs, logger }) -> summary counts.
// Invariant: Atomic PENDING/expired-SENDING claims prevent duplicate concurrent sends; zero emails/secrets/PII appear in logs or errors.

import Notification from '../models/notificationModel.js';
import WaitlistEntry from '../models/waitlistEntryModel.js';
import Doctor from '../models/doctorModel.js';
import User from '../models/userModel.js';
import { buildWaitlistOfferEmail, sanitizeEmailError } from './emailSender.js';

const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_LEASE_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;

export async function dispatchPendingWaitlistEmails({
  now = new Date(),
  emailSender,
  frontendBaseUrl = null,
  maxAttempts = 5,
  retryBaseSeconds = 60,
  batchSize = DEFAULT_BATCH_SIZE,
  leaseMs = DEFAULT_LEASE_MS,
  logger = null,
  notificationModel = Notification,
  waitlistEntryModel = WaitlistEntry,
  doctorModel = Doctor,
  userModel = User,
} = {}) {
  const startedAtMs = Date.now();

  if (!emailSender?.enabled) {
    logger?.debug?.(
      { reason: 'EMAIL_TRANSPORT_DISABLED' },
      'waitlist email dispatch skipped (transport disabled)',
    );
    return {
      skipped: true,
      reason: 'EMAIL_TRANSPORT_DISABLED',
      claimed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      skippedStale: 0,
      recoveredStale: 0,
      durationMs: Date.now() - startedAtMs,
    };
  }

  let claimed = 0;
  let sent = 0;
  let retried = 0;
  let failed = 0;
  let skippedStale = 0;
  let recoveredStale = 0;

  // Recover any stale SENDING leases that already exhausted maxAttempts so they terminate cleanly.
  while (claimed < batchSize) {
    const exhaustedLease = await notificationModel.findOneAndUpdate(
      {
        type: 'WAITLIST_OFFERED',
        emailDeliveryStatus: 'SENDING',
        emailNextAttemptAt: { $lte: now },
        emailAttempts: { $gte: maxAttempts },
      },
      {
        $set: {
          emailDeliveryStatus: 'FAILED',
          emailLastError: 'STALE_LEASE_MAX_ATTEMPTS',
        },
      },
      {
        sort: { emailNextAttemptAt: 1, createdAt: 1 },
        returnDocument: 'before',
      },
    );
    if (!exhaustedLease) {
      break;
    }
    claimed += 1;
    recoveredStale += 1;
    failed += 1;
  }

  while (claimed < batchSize) {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const prev = await notificationModel.findOneAndUpdate(
      {
        type: 'WAITLIST_OFFERED',
        emailAttempts: { $lt: maxAttempts },
        $or: [
          { emailDeliveryStatus: 'PENDING', emailNextAttemptAt: { $lte: now } },
          { emailDeliveryStatus: 'SENDING', emailNextAttemptAt: { $lte: now } },
        ],
      },
      {
        $set: {
          emailDeliveryStatus: 'SENDING',
          emailLastAttemptAt: now,
          emailNextAttemptAt: leaseUntil,
        },
        $inc: { emailAttempts: 1 },
      },
      {
        sort: { emailNextAttemptAt: 1, createdAt: 1 },
        returnDocument: 'before',
      },
    );

    if (!prev) {
      break;
    }

    claimed += 1;
    if (prev.emailDeliveryStatus === 'SENDING') {
      recoveredStale += 1;
    }
    const attemptNumber = (prev.emailAttempts ?? 0) + 1;

    // Freshness & eligibility check strictly outside any booking transaction.
    let skipReason = null;
    let entry = null;
    let doctor = null;
    let patient = null;

    if (!prev.waitlistEntryId) {
      skipReason = 'OFFER_NO_LONGER_ACTIVE';
    } else {
      entry = await waitlistEntryModel.findById(prev.waitlistEntryId);
      if (!entry || entry.status !== 'OFFERED') {
        skipReason = 'OFFER_NO_LONGER_ACTIVE';
      } else if (!entry.offerExpiresAt || new Date(entry.offerExpiresAt).getTime() <= now.getTime()) {
        skipReason = 'OFFER_EXPIRED';
      } else {
        [doctor, patient] = await Promise.all([
          doctorModel
            .findOne({ _id: entry.doctorId, active: true, deletedAt: null, acceptingBookings: true })
            .select('name speciality timezone'),
          userModel
            .findOne({ _id: entry.patientId, role: 'PATIENT', active: true, deletedAt: null })
            .select('email name'),
        ]);

        if (!doctor) {
          skipReason = 'DOCTOR_UNAVAILABLE';
        } else if (!patient || typeof patient.email !== 'string' || patient.email.trim().length === 0) {
          skipReason = 'RECIPIENT_MISSING';
        }
      }
    }

    if (skipReason) {
      await notificationModel.updateOne(
        { _id: prev._id, emailDeliveryStatus: 'SENDING' },
        {
          $set: {
            emailDeliveryStatus: 'SKIPPED',
            emailLastError: skipReason,
          },
        },
      );
      skippedStale += 1;
      continue;
    }

    const emailPayload = buildWaitlistOfferEmail({
      doctorName: doctor.name,
      speciality: doctor.speciality,
      dateKey: entry.dateKey,
      slotStartAt: entry.offeredSlotStartAt,
      slotEndAt: entry.offeredSlotEndAt,
      timezone: entry.timezone || doctor.timezone || 'Asia/Kolkata',
      offerExpiresAt: entry.offerExpiresAt,
      frontendBaseUrl,
      linkPath: prev.metadata?.linkPath || `/waitlist?offer=${String(entry._id)}`,
      dedupeKey: prev.dedupeKey,
      fromAddress: emailSender.from || '',
    });

    try {
      await emailSender.send({
        to: patient.email.trim(),
        subject: emailPayload.subject,
        text: emailPayload.text,
        html: emailPayload.html,
        messageId: emailPayload.messageId,
      });

      await notificationModel.updateOne(
        { _id: prev._id, emailDeliveryStatus: 'SENDING' },
        {
          $set: {
            emailDeliveryStatus: 'SENT',
            emailSentAt: now,
            emailLastError: '',
          },
        },
      );
      sent += 1;
    } catch (err) {
      const safeError = sanitizeEmailError(err);

      if (attemptNumber >= maxAttempts) {
        await notificationModel.updateOne(
          { _id: prev._id, emailDeliveryStatus: 'SENDING' },
          {
            $set: {
              emailDeliveryStatus: 'FAILED',
              emailLastError: safeError,
            },
          },
        );
        failed += 1;
      } else {
        const delayMs = Math.min(
          retryBaseSeconds * 1000 * (2 ** (attemptNumber - 1)),
          MAX_BACKOFF_MS,
        );
        await notificationModel.updateOne(
          { _id: prev._id, emailDeliveryStatus: 'SENDING' },
          {
            $set: {
              emailDeliveryStatus: 'PENDING',
              emailNextAttemptAt: new Date(now.getTime() + delayMs),
              emailLastError: safeError,
            },
          },
        );
        retried += 1;
      }
    }
  }

  const summary = {
    skipped: false,
    claimed,
    sent,
    retried,
    failed,
    skippedStale,
    recoveredStale,
    durationMs: Date.now() - startedAtMs,
  };

  logger?.info({ summary }, 'waitlist email dispatch complete');
  return summary;
}
