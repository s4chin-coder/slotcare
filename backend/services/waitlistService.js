// Responsibility: Implement FIFO doctor/date waitlist joins, transactional slot offers, expiry advancement, leaves, and atomic claims.
// Input/Output: Validated actor/doctor/date/entry commands -> safe waitlist DTOs, HELD appointments, outbox notifications, and audits.
// Invariant: Freed future slots transition directly to OFFERED in-transaction; partial unique indexes and expiry checks block double claims.

import mongoose from 'mongoose';
import WaitlistEntry from '../models/waitlistEntryModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Appointment from '../models/appointmentModel.js';
import Doctor from '../models/doctorModel.js';
import User from '../models/userModel.js';
import Notification from '../models/notificationModel.js';
import { getZonedDateParts, zonedWallTimeToUtc } from './availabilityService.js';
import { createAuditService, hashRequestPayload } from './auditService.js';
import { AppError } from '../utils/appError.js';

const MS_PER_MINUTE = 60_000;
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_OFFER_TTL_MINUTES = 30;
const DEFAULT_HOLD_MINUTES = 10;

export function toDoctorDateKey(utcDate, timeZone = 'Asia/Kolkata') {
  const parts = getZonedDateParts(new Date(utcDate), timeZone);
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function getZonedDayUtcWindow(dateKey, timeZone = 'Asia/Kolkata') {
  if (typeof dateKey !== 'string' || !DATE_KEY_REGEX.test(dateKey)) {
    throw AppError.validationFailed(
      { date: ['Date must be a valid YYYY-MM-DD calendar date.'] },
      'Invalid date format.',
    );
  }
  const [year, month, day] = dateKey.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw AppError.validationFailed(
      { date: ['Date must be a valid YYYY-MM-DD calendar date.'] },
      'Invalid date value.',
    );
  }

  const dayStartUtc = zonedWallTimeToUtc({ year, month, day, hour: 0, minute: 0, timeZone });
  const nextCal = new Date(Date.UTC(year, month - 1, day + 1));
  const nextDayStartUtc = zonedWallTimeToUtc({
    year: nextCal.getUTCFullYear(),
    month: nextCal.getUTCMonth() + 1,
    day: nextCal.getUTCDate(),
    hour: 0,
    minute: 0,
    timeZone,
  });

  return { dayStartUtc, nextDayStartUtc };
}

function buildReservationKey(doctorId, startAt) {
  return `${String(doctorId)}:${new Date(startAt).toISOString()}`;
}

function attachSession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

function isTransientTransactionError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (typeof err.hasErrorLabel === 'function') {
    return (
      err.hasErrorLabel('TransientTransactionError') ||
      err.hasErrorLabel('UnknownTransactionCommitResult')
    );
  }
  const labels = Array.isArray(err.errorLabels) ? err.errorLabels : [];
  return (
    labels.includes('TransientTransactionError') ||
    labels.includes('UnknownTransactionCommitResult')
  );
}

async function runInTransaction(startSession, fn, maxAttempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const session = await startSession();
    try {
      let output;
      await session.withTransaction(async () => {
        output = await fn(session);
      });
      return output;
    } catch (err) {
      lastError = err;
      if (err instanceof AppError || !isTransientTransactionError(err) || attempt === maxAttempts) {
        throw err;
      }
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
}

function toSafeAppointment(doc, holdExpiresAt = null) {
  return {
    id: String(doc._id ?? doc.id),
    patientId: String(doc.patientId),
    doctorId: String(doc.doctorId),
    slotId: String(doc.slotId),
    startAt: doc.startAt,
    endAt: doc.endAt,
    timezone: doc.timezone,
    status: doc.status,
    feeMinor: doc.feeMinor,
    currency: doc.currency,
    paymentStatus: doc.paymentStatus,
    statusVersion: doc.statusVersion,
    cancellation: doc.cancellation ?? null,
    noShowReason: doc.noShowReason ?? '',
    snapshots: {
      patientName: doc.snapshots?.patientName ?? '',
      doctorName: doc.snapshots?.doctorName ?? '',
      doctorSpeciality: doc.snapshots?.doctorSpeciality ?? '',
    },
    ...(holdExpiresAt ? { holdExpiresAt } : {}),
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

export function toSafeWaitlistEntry(doc, doctorSummary = null) {
  return {
    id: String(doc._id ?? doc.id),
    doctorId: String(doc.doctorId),
    dateKey: doc.dateKey,
    timezone: doc.timezone,
    status: doc.status,
    offeredSlotId: doc.offeredSlotId ? String(doc.offeredSlotId) : null,
    offeredSlotStartAt: doc.offeredSlotStartAt ?? null,
    offeredSlotEndAt: doc.offeredSlotEndAt ?? null,
    offerExpiresAt: doc.offerExpiresAt ?? null,
    offerCount: doc.offerCount ?? 0,
    claimedAppointmentId: doc.claimedAppointmentId ? String(doc.claimedAppointmentId) : null,
    leftAt: doc.leftAt ?? null,
    claimedAt: doc.claimedAt ?? null,
    expiredAt: doc.expiredAt ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
    ...(doctorSummary ? { doctor: doctorSummary } : {}),
  };
}

export function createWaitlistService({
  waitlistEntryModel = WaitlistEntry,
  slotModel = AvailabilitySlot,
  appointmentModel = Appointment,
  doctorModel = Doctor,
  userModel = User,
  notificationModel = Notification,
  auditService = createAuditService(),
  paymentAndNotificationService = null,
  defaultOfferTtlMinutes = DEFAULT_OFFER_TTL_MINUTES,
  defaultHoldMinutes = DEFAULT_HOLD_MINUTES,
  startSession = () => mongoose.startSession(),
  nowFn = () => new Date(),
} = {}) {
  function resolveTtlMinutes(explicit) {
    return typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0
      ? explicit
      : defaultOfferTtlMinutes;
  }

  function resolveHoldMinutes(explicit) {
    return typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0
      ? explicit
      : defaultHoldMinutes;
  }

  async function clearSlotToStatus({ slotId, doctorId, status, session }) {
    await slotModel.updateOne(
      { _id: slotId, doctorId },
      {
        $set: {
          status,
          appointmentId: null,
          heldByPatientId: null,
          holdExpiresAt: null,
          offeredToPatientId: null,
          offeredWaitlistEntryId: null,
          offerExpiresAt: null,
        },
      },
      { session },
    );
  }

  async function enqueueWaitlistOfferNotification({
    candidate,
    doctor,
    slot,
    offerExpiresAt,
    nextOfferCount,
    now,
    session,
  }) {
    const entryIdStr = String(candidate._id);
    const dedupeKey = `waitlist-offer:${entryIdStr}:${String(slot._id)}:${nextOfferCount}`;
    const metadata = {
      waitlistEntryId: entryIdStr,
      doctorId: String(doctor._id),
      dateKey: candidate.dateKey,
      slotStartAt: new Date(slot.startAt).toISOString(),
      slotEndAt: new Date(slot.endAt).toISOString(),
      offerExpiresAt: offerExpiresAt.toISOString(),
      linkPath: `/waitlist?offer=${entryIdStr}`,
    };

    await notificationModel.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          recipientId: candidate.patientId,
          recipientRole: 'PATIENT',
          type: 'WAITLIST_OFFERED',
          appointmentId: null,
          waitlistEntryId: candidate._id,
          title: 'A slot opened up on your waitlist',
          body: 'An earlier slot is temporarily reserved for you. Open Waitlist to claim it before the offer expires.',
          metadata,
          dedupeKey,
          deliveryStatus: 'PERSISTED',
          readAt: null,
          emailDeliveryStatus: 'PENDING',
          emailAttempts: 0,
          emailNextAttemptAt: now,
          emailLastAttemptAt: null,
          emailSentAt: null,
          emailLastError: '',
        },
      },
      { upsert: true, session },
    );
  }

  async function offerFreedSlotTx({
    slotId,
    doctorId,
    now = nowFn(),
    session,
    offerTtlMinutes,
    source = 'slot_freed',
    requestId = 'system-waitlist-offer',
  }) {
    const slot = await attachSession(slotModel.findOne({ _id: slotId, doctorId }), session);
    if (!slot) {
      return { offered: false, reason: 'SLOT_NOT_FOUND' };
    }

    const doctor = await attachSession(doctorModel.findById(doctorId), session);
    if (!doctor || !doctor.active || doctor.deletedAt !== null) {
      await clearSlotToStatus({ slotId: slot._id, doctorId, status: 'BLOCKED', session });
      return { offered: false, reason: 'DOCTOR_UNAVAILABLE' };
    }

    if (!doctor.acceptingBookings) {
      await clearSlotToStatus({ slotId: slot._id, doctorId, status: 'AVAILABLE', session });
      return { offered: false, reason: 'DOCTOR_PAUSED' };
    }

    const slotStartMs = new Date(slot.startAt).getTime();
    if (slotStartMs <= now.getTime()) {
      await clearSlotToStatus({ slotId: slot._id, doctorId, status: 'AVAILABLE', session });
      return { offered: false, reason: 'SLOT_IN_PAST' };
    }

    const doctorTz = doctor.timezone || 'Asia/Kolkata';
    const dateKey = toDoctorDateKey(slot.startAt, doctorTz);
    const { dayStartUtc, nextDayStartUtc } = getZonedDayUtcWindow(dateKey, doctorTz);

    const candidates = await attachSession(
      waitlistEntryModel
        .find({ doctorId: doctor._id, dateKey, status: 'WAITING' })
        .sort({ createdAt: 1, _id: 1 }),
      session,
    );

    const ttlMs = resolveTtlMinutes(offerTtlMinutes) * MS_PER_MINUTE;
    const offerExpiresAt = new Date(Math.min(now.getTime() + ttlMs, slotStartMs));

    for (const candidate of candidates) {
      const activePatient = await attachSession(
        userModel
          .findOne({
            _id: candidate.patientId,
            role: 'PATIENT',
            active: true,
            deletedAt: null,
          })
          .select('_id'),
        session,
      );
      if (!activePatient) {
        continue;
      }

      const existingOffer = await attachSession(
        waitlistEntryModel
          .findOne({
            patientId: candidate.patientId,
            doctorId: doctor._id,
            dateKey,
            status: 'OFFERED',
          })
          .select('_id'),
        session,
      );
      if (existingOffer) {
        continue;
      }

      const existingAppt = await attachSession(
        appointmentModel
          .findOne({
            patientId: candidate.patientId,
            doctorId: doctor._id,
            deletedAt: null,
            status: { $in: ['HELD', 'CONFIRMED'] },
            startAt: { $gte: dayStartUtc, $lt: nextDayStartUtc },
          })
          .select('_id'),
        session,
      );
      if (existingAppt) {
        continue;
      }

      const nextOfferCount = (candidate.offerCount ?? 0) + 1;
      const offeredEntry = await waitlistEntryModel.findOneAndUpdate(
        { _id: candidate._id, status: 'WAITING' },
        {
          $set: {
            status: 'OFFERED',
            offeredSlotId: slot._id,
            offeredSlotStartAt: slot.startAt,
            offeredSlotEndAt: slot.endAt,
            offerExpiresAt,
          },
          $inc: { offerCount: 1 },
        },
        { returnDocument: 'after', session },
      );

      if (!offeredEntry) {
        continue;
      }

      await slotModel.updateOne(
        { _id: slot._id, doctorId: doctor._id },
        {
          $set: {
            status: 'OFFERED',
            appointmentId: null,
            heldByPatientId: null,
            holdExpiresAt: null,
            offeredToPatientId: candidate.patientId,
            offeredWaitlistEntryId: candidate._id,
            offerExpiresAt,
          },
        },
        { session },
      );

      await enqueueWaitlistOfferNotification({
        candidate: offeredEntry,
        doctor,
        slot,
        offerExpiresAt,
        nextOfferCount,
        now,
        session,
      });

      await auditService.recordAuditEvent(
        {
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'waitlistEntry',
          entityId: candidate._id,
          action: 'WAITLIST_OFFERED',
          safeBefore: { status: 'WAITING' },
          safeAfter: {
            status: 'OFFERED',
            doctorId: String(doctor._id),
            dateKey,
            slotId: String(slot._id),
            offerCount: nextOfferCount,
            offerExpiresAt: offerExpiresAt.toISOString(),
            source,
          },
          requestId,
        },
        { session },
      );

      return {
        offered: true,
        entryId: String(candidate._id),
        offerExpiresAt,
      };
    }

    await clearSlotToStatus({ slotId: slot._id, doctorId: doctor._id, status: 'AVAILABLE', session });
    return { offered: false, reason: 'NO_ELIGIBLE_WAITLIST' };
  }

  async function expireSingleOfferTx({
    entryId,
    now = nowFn(),
    session,
    offerTtlMinutes,
    requestId = 'system-waitlist-expiry',
  }) {
    const expired = await waitlistEntryModel.findOneAndUpdate(
      {
        _id: entryId,
        status: 'OFFERED',
        offerExpiresAt: { $lte: now },
      },
      {
        $set: {
          status: 'EXPIRED',
          expiredAt: now,
          offeredSlotId: null,
          offeredSlotStartAt: null,
          offeredSlotEndAt: null,
          offerExpiresAt: null,
        },
      },
      { returnDocument: 'before', session },
    );

    if (!expired) {
      return { expired: false, advanced: false };
    }

    await auditService.recordAuditEvent(
      {
        actorId: null,
        actorRole: 'SYSTEM',
        entityType: 'waitlistEntry',
        entityId: expired._id,
        action: 'WAITLIST_OFFER_EXPIRED',
        safeBefore: { status: 'OFFERED' },
        safeAfter: {
          status: 'EXPIRED',
          doctorId: String(expired.doctorId),
          dateKey: expired.dateKey,
          slotId: expired.offeredSlotId ? String(expired.offeredSlotId) : null,
        },
        requestId,
      },
      { session },
    );

    if (!expired.offeredSlotId) {
      return { expired: true, advanced: false, reason: 'NO_SLOT_LINKED' };
    }

    const slotState = await attachSession(
      slotModel.findOne({ _id: expired.offeredSlotId, doctorId: expired.doctorId }),
      session,
    );
    if (
      !slotState ||
      slotState.status !== 'OFFERED' ||
      String(slotState.offeredWaitlistEntryId) !== String(expired._id)
    ) {
      return { expired: true, advanced: false, reason: 'SLOT_STATE_CHANGED' };
    }

    const handoff = await offerFreedSlotTx({
      slotId: expired.offeredSlotId,
      doctorId: expired.doctorId,
      now,
      session,
      offerTtlMinutes,
      source: 'offer_expired',
      requestId,
    });

    return {
      expired: true,
      advanced: handoff.offered,
      handoff,
    };
  }

  async function expireAndAdvanceWaitlistOffers({
    now = nowFn(),
    doctorId = null,
    slotId = null,
    offerTtlMinutes,
    limit = 100,
    requestId = 'system-waitlist-expiry',
  } = {}) {
    const filter = {
      status: 'OFFERED',
      offerExpiresAt: { $lte: now },
    };
    if (doctorId) {
      filter.doctorId = doctorId;
    }
    if (slotId) {
      filter.offeredSlotId = slotId;
    }

    const candidates = await waitlistEntryModel
      .find(filter)
      .sort({ offerExpiresAt: 1, _id: 1 })
      .limit(limit)
      .select('_id');

    const summary = {
      scanned: candidates.length,
      expiredCount: 0,
      reofferedCount: 0,
      returnedAvailableCount: 0,
      skipped: 0,
      failed: 0,
    };

    for (const candidate of candidates) {
      try {
        const result = await runInTransaction(startSession, (session) =>
          expireSingleOfferTx({
            entryId: candidate._id,
            now,
            session,
            offerTtlMinutes,
            requestId,
          }),
        );

        if (!result.expired) {
          summary.skipped += 1;
        } else {
          summary.expiredCount += 1;
          if (result.handoff?.offered) {
            summary.reofferedCount += 1;
          } else if (
            result.handoff?.reason === 'NO_ELIGIBLE_WAITLIST' ||
            result.handoff?.reason === 'DOCTOR_PAUSED' ||
            result.handoff?.reason === 'SLOT_IN_PAST'
          ) {
            summary.returnedAvailableCount += 1;
          }
        }
      } catch {
        summary.failed += 1;
      }
    }

    return summary;
  }

  async function joinWaitlist({ patientId, doctorId, dateKey, now = nowFn(), requestId }) {
    try {
      return await runInTransaction(startSession, async (session) => {
        const doctor = await attachSession(
          doctorModel.findOne({ _id: doctorId, active: true, deletedAt: null }),
          session,
        );
        if (!doctor) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
        }
        if (!doctor.acceptingBookings) {
          throw AppError.conflict(
            'DOCTOR_NOT_ACCEPTING_BOOKINGS',
            'This doctor is not currently accepting waitlist entries or bookings.',
          );
        }

        const doctorTz = doctor.timezone || 'Asia/Kolkata';
        const todayKey = toDoctorDateKey(now, doctorTz);
        if (dateKey < todayKey) {
          throw AppError.validationFailed(
            { date: ['Waitlist date cannot be in the past.'] },
            'Waitlist date cannot be in the past.',
          );
        }

        const { dayStartUtc, nextDayStartUtc } = getZonedDayUtcWindow(dateKey, doctorTz);

        const patient = await attachSession(
          userModel
            .findOne({ _id: patientId, role: 'PATIENT', active: true, deletedAt: null })
            .select('_id'),
          session,
        );
        if (!patient) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Patient account not found.');
        }

        const existingAppt = await attachSession(
          appointmentModel
            .findOne({
              patientId,
              doctorId: doctor._id,
              deletedAt: null,
              status: { $in: ['HELD', 'CONFIRMED'] },
              startAt: { $gte: dayStartUtc, $lt: nextDayStartUtc },
            })
            .select('_id'),
          session,
        );
        if (existingAppt) {
          throw AppError.conflict(
            'ALREADY_BOOKED_FOR_DATE',
            'You already have an active appointment with this doctor on this date.',
          );
        }

        const existingEntry = await attachSession(
          waitlistEntryModel
            .findOne({
              patientId,
              doctorId: doctor._id,
              dateKey,
              status: { $in: ['WAITING', 'OFFERED'] },
            })
            .select('_id'),
          session,
        );
        if (existingEntry) {
          throw AppError.conflict(
            'WAITLIST_ALREADY_JOINED',
            'You are already on the waitlist for this doctor and date.',
          );
        }

        const openSlot = await attachSession(
          slotModel
            .findOne({
              doctorId: doctor._id,
              scheduleVersion: doctor.scheduleVersion,
              status: 'AVAILABLE',
              startAt: {
                $gt: now,
                $gte: dayStartUtc,
                $lt: nextDayStartUtc,
              },
            })
            .select('_id'),
          session,
        );
        if (openSlot) {
          throw AppError.conflict(
            'SLOTS_AVAILABLE',
            'Open slots are currently available for this date. Please book a slot directly.',
          );
        }

        const createdList = await waitlistEntryModel.create(
          [
            {
              patientId,
              doctorId: doctor._id,
              dateKey,
              timezone: doctorTz,
              status: 'WAITING',
              offeredSlotId: null,
              offeredSlotStartAt: null,
              offeredSlotEndAt: null,
              offerExpiresAt: null,
              offerCount: 0,
              claimedAppointmentId: null,
            },
          ],
          { session },
        );
        const created = Array.isArray(createdList) ? createdList[0] : createdList;

        await auditService.recordAuditEvent(
          {
            actorId: patientId,
            actorRole: 'PATIENT',
            entityType: 'waitlistEntry',
            entityId: created._id,
            action: 'WAITLIST_JOINED',
            safeBefore: null,
            safeAfter: {
              doctorId: String(doctor._id),
              dateKey,
              status: 'WAITING',
            },
            requestId,
          },
          { session },
        );

        return toSafeWaitlistEntry(created, {
          id: String(doctor._id),
          name: doctor.name,
          speciality: doctor.speciality,
          timezone: doctorTz,
          consultationFeeMinor: doctor.consultationFeeMinor,
          currency: doctor.currency,
          acceptingBookings: Boolean(doctor.acceptingBookings),
          removed: false,
        });
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw AppError.conflict(
          'WAITLIST_ALREADY_JOINED',
          'You are already on the waitlist for this doctor and date.',
          { cause: err },
        );
      }
      throw err;
    }
  }

  async function leaveWaitlist({
    patientId,
    entryId,
    now = nowFn(),
    offerTtlMinutes,
    requestId,
  }) {
    return runInTransaction(startSession, async (session) => {
      const existing = await attachSession(
        waitlistEntryModel.findOne({ _id: entryId, patientId }),
        session,
      );
      if (!existing) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Waitlist entry not found.');
      }
      if (existing.status !== 'WAITING' && existing.status !== 'OFFERED') {
        throw AppError.conflict(
          'WAITLIST_ENTRY_NOT_ACTIVE',
          'This waitlist entry is no longer active.',
        );
      }

      const prevStatus = existing.status;
      const prevSlotId = existing.offeredSlotId;

      const updated = await waitlistEntryModel.findOneAndUpdate(
        { _id: existing._id, patientId, status: prevStatus },
        {
          $set: {
            status: 'LEFT',
            leftAt: now,
            offeredSlotId: null,
            offeredSlotStartAt: null,
            offeredSlotEndAt: null,
            offerExpiresAt: null,
          },
        },
        { returnDocument: 'after', session },
      );

      if (!updated) {
        throw AppError.conflict(
          'WAITLIST_ENTRY_NOT_ACTIVE',
          'This waitlist entry is no longer active.',
        );
      }

      let handoff = null;
      if (prevStatus === 'OFFERED' && prevSlotId) {
        const slotState = await attachSession(
          slotModel.findOne({ _id: prevSlotId, doctorId: existing.doctorId }),
          session,
        );
        if (
          slotState &&
          slotState.status === 'OFFERED' &&
          String(slotState.offeredWaitlistEntryId) === String(existing._id)
        ) {
          handoff = await offerFreedSlotTx({
            slotId: prevSlotId,
            doctorId: existing.doctorId,
            now,
            session,
            offerTtlMinutes,
            source: 'waitlist_left',
            requestId,
          });
        }
      }

      await auditService.recordAuditEvent(
        {
          actorId: patientId,
          actorRole: 'PATIENT',
          entityType: 'waitlistEntry',
          entityId: existing._id,
          action: 'WAITLIST_LEFT',
          safeBefore: { status: prevStatus },
          safeAfter: {
            status: 'LEFT',
            doctorId: String(existing.doctorId),
            dateKey: existing.dateKey,
            reoffered: Boolean(handoff?.offered),
          },
          requestId,
        },
        { session },
      );

      return toSafeWaitlistEntry(updated);
    });
  }

  async function claimWaitlistOffer({
    patientId,
    entryId,
    idempotencyKey,
    now = nowFn(),
    holdMinutes,
    offerTtlMinutes,
    requestId,
  }) {
    const resolvedHoldMinutes = resolveHoldMinutes(holdMinutes);
    const route = `POST /api/v1/waitlist/${entryId}/claim`;
    const requestHash = hashRequestPayload({
      entryId: String(entryId),
      patientId: String(patientId),
    });

    // Check offer expiry first in its own committed transaction so advancing the queue
    // is never rolled back when we return 409 WAITLIST_OFFER_EXPIRED.
    const preCheck = await waitlistEntryModel.findOne({ _id: entryId, patientId });
    if (!preCheck) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Waitlist entry not found.');
    }

    if (preCheck.status === 'OFFERED' && preCheck.offerExpiresAt && preCheck.offerExpiresAt.getTime() <= now.getTime()) {
      await runInTransaction(startSession, (session) =>
        expireSingleOfferTx({
          entryId: preCheck._id,
          now,
          session,
          offerTtlMinutes,
          requestId,
        }),
      );
      throw AppError.conflict(
        'WAITLIST_OFFER_EXPIRED',
        'This waitlist offer has expired and the slot has been released.',
      );
    }

    let expiryDetectedInTx = false;
    let txResult;
    try {
      txResult = await runInTransaction(startSession, async (session) => {
        expiryDetectedInTx = false;

        const idem = await auditService.findOrReserveKey({
          actorId: patientId,
          route,
          key: idempotencyKey,
          requestHash,
          session,
        });

        if (idem.replayed) {
          return {
            replayed: true,
            statusCode: idem.responseStatus,
            appointment: idem.responseBody,
            waitlistEntry: null,
          };
        }

        const entry = await attachSession(
          waitlistEntryModel.findOne({ _id: entryId, patientId }),
          session,
        );
        if (!entry) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Waitlist entry not found.');
        }

        if (entry.status === 'CLAIMED') {
          throw AppError.conflict(
            'WAITLIST_ALREADY_CLAIMED',
            'This waitlist offer has already been claimed.',
          );
        }
        if (entry.status === 'EXPIRED') {
          throw AppError.conflict(
            'WAITLIST_OFFER_EXPIRED',
            'This waitlist offer has expired.',
          );
        }
        if (entry.status !== 'OFFERED' || !entry.offeredSlotId || !entry.offerExpiresAt) {
          throw AppError.conflict(
            'WAITLIST_OFFER_NOT_ACTIVE',
            'This waitlist entry does not have an active offer to claim.',
          );
        }

        if (entry.offerExpiresAt.getTime() <= now.getTime()) {
          expiryDetectedInTx = true;
          await expireSingleOfferTx({
            entryId: entry._id,
            now,
            session,
            offerTtlMinutes,
            requestId,
          });
          await auditService.finalizeIdempotencyKey({
            id: idem.record._id,
            status: 409,
            responseReference: String(entry._id),
            responseBody: { code: 'WAITLIST_OFFER_EXPIRED', entryId: String(entry._id) },
            session,
          });
          return { expiredInTx: true };
        }

        const doctor = await attachSession(
          doctorModel.findOne({ _id: entry.doctorId, active: true, deletedAt: null }),
          session,
        );
        if (!doctor) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
        }
        if (!doctor.acceptingBookings) {
          throw AppError.conflict(
            'DOCTOR_NOT_ACCEPTING_BOOKINGS',
            'This doctor is not currently accepting new bookings.',
          );
        }

        const patient = await attachSession(
          userModel.findOne({ _id: patientId, role: 'PATIENT', active: true, deletedAt: null }),
          session,
        );
        if (!patient) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Patient account not found.');
        }

        const holdExpiresAt = new Date(now.getTime() + resolvedHoldMinutes * MS_PER_MINUTE);

        const claimedSlot = await slotModel.findOneAndUpdate(
          {
            _id: entry.offeredSlotId,
            doctorId: entry.doctorId,
            status: 'OFFERED',
            offeredToPatientId: patientId,
            offeredWaitlistEntryId: entry._id,
            offerExpiresAt: { $gt: now },
            startAt: { $gt: now },
          },
          {
            $set: {
              status: 'HELD',
              heldByPatientId: patientId,
              holdExpiresAt,
              offeredToPatientId: null,
              offeredWaitlistEntryId: null,
              offerExpiresAt: null,
            },
          },
          { returnDocument: 'before', session },
        );

        if (!claimedSlot) {
          const checkSlot = await attachSession(
            slotModel.findOne({ _id: entry.offeredSlotId, doctorId: entry.doctorId }),
            session,
          );
          if (
            checkSlot &&
            checkSlot.status === 'OFFERED' &&
            String(checkSlot.offeredWaitlistEntryId) === String(entry._id) &&
            checkSlot.offerExpiresAt &&
            checkSlot.offerExpiresAt.getTime() <= now.getTime()
          ) {
            expiryDetectedInTx = true;
            await expireSingleOfferTx({
              entryId: entry._id,
              now,
              session,
              offerTtlMinutes,
              requestId,
            });
            await auditService.finalizeIdempotencyKey({
              id: idem.record._id,
              status: 409,
              responseReference: String(entry._id),
              responseBody: { code: 'WAITLIST_OFFER_EXPIRED', entryId: String(entry._id) },
              session,
            });
            return { expiredInTx: true };
          }
          throw AppError.conflict(
            'WAITLIST_OFFER_NOT_ACTIVE',
            'The offered slot is no longer available to claim.',
          );
        }

        const feeMinor = doctor.consultationFeeMinor;
        const currency = doctor.currency;
        const newApptList = await appointmentModel.create(
          [
            {
              patientId: patient._id,
              doctorId: doctor._id,
              slotId: claimedSlot._id,
              startAt: claimedSlot.startAt,
              endAt: claimedSlot.endAt,
              timezone: claimedSlot.timezone,
              status: 'HELD',
              feeMinor,
              currency,
              paymentStatus: feeMinor === 0 ? 'NOT_REQUIRED' : 'PENDING',
              activeReservationKey: buildReservationKey(doctor._id, claimedSlot.startAt),
              statusVersion: 1,
              snapshots: {
                patientName: patient.name ?? '',
                doctorName: doctor.name ?? '',
                doctorSpeciality: doctor.speciality ?? '',
              },
            },
          ],
          { session },
        );
        const createdAppt = Array.isArray(newApptList) ? newApptList[0] : newApptList;

        await slotModel.updateOne(
          { _id: claimedSlot._id },
          { $set: { appointmentId: createdAppt._id } },
          { session },
        );

        const claimedEntry = await waitlistEntryModel.findOneAndUpdate(
          {
            _id: entry._id,
            patientId,
            status: 'OFFERED',
            offerExpiresAt: { $gt: now },
          },
          {
            $set: {
              status: 'CLAIMED',
              claimedAt: now,
              claimedAppointmentId: createdAppt._id,
            },
          },
          { returnDocument: 'after', session },
        );

        if (!claimedEntry) {
          throw AppError.conflict(
            'WAITLIST_OFFER_NOT_ACTIVE',
            'This waitlist offer is no longer active.',
          );
        }

        await auditService.recordAuditEvent(
          {
            actorId: patientId,
            actorRole: 'PATIENT',
            entityType: 'waitlistEntry',
            entityId: entry._id,
            action: 'WAITLIST_CLAIMED',
            safeBefore: { status: 'OFFERED' },
            safeAfter: {
              status: 'CLAIMED',
              doctorId: String(doctor._id),
              dateKey: entry.dateKey,
              slotId: String(claimedSlot._id),
              appointmentId: String(createdAppt._id),
            },
            requestId,
          },
          { session },
        );

        await auditService.recordAuditEvent(
          {
            actorId: patientId,
            actorRole: 'PATIENT',
            entityType: 'appointment',
            entityId: createdAppt._id,
            action: 'APPOINTMENT_HELD',
            safeBefore: { status: 'OFFERED' },
            safeAfter: { status: 'HELD', feeMinor, currency, source: 'waitlist_claim' },
            requestId,
          },
          { session },
        );

        const cachedSummary = {
          id: String(createdAppt._id),
          appointmentId: String(createdAppt._id),
          status: createdAppt.status,
          paymentStatus: createdAppt.paymentStatus,
          slotId: String(createdAppt.slotId),
          startAt: new Date(createdAppt.startAt).toISOString(),
          endAt: new Date(createdAppt.endAt).toISOString(),
          timezone: createdAppt.timezone,
          feeMinor: createdAppt.feeMinor,
          currency: createdAppt.currency,
          holdExpiresAt: holdExpiresAt.toISOString(),
          waitlistEntryId: String(entry._id),
        };

        await auditService.finalizeIdempotencyKey({
          id: idem.record._id,
          status: 201,
          responseReference: String(createdAppt._id),
          responseBody: cachedSummary,
          session,
        });

        return {
          replayed: false,
          statusCode: 201,
          appointment: toSafeAppointment(createdAppt, holdExpiresAt),
          waitlistEntry: toSafeWaitlistEntry(claimedEntry),
        };
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw AppError.conflict(
          'WAITLIST_ALREADY_CLAIMED',
          'This waitlist offer has already been claimed.',
          { cause: err },
        );
      }
      throw err;
    }

    if (expiryDetectedInTx || txResult?.expiredInTx) {
      throw AppError.conflict(
        'WAITLIST_OFFER_EXPIRED',
        'This waitlist offer has expired and the slot has been released.',
      );
    }

    const apptId = txResult.appointment?.id ?? txResult.appointment?.appointmentId;
    const feeMinor = txResult.appointment?.feeMinor ?? 0;

    let paymentBundle = null;
    if (paymentAndNotificationService && apptId && feeMinor > 0) {
      try {
        const orderRes = await paymentAndNotificationService.createPaymentOrder({
          patientId,
          appointmentId: apptId,
          requestId,
        });
        paymentBundle = {
          payment: orderRes.payment,
          order: orderRes.order,
          keyId: orderRes.keyId,
          reused: orderRes.reused,
        };
      } catch (err) {
        if (!txResult.replayed) {
          throw err;
        }
      }
    }

    return {
      replayed: txResult.replayed,
      statusCode: txResult.statusCode,
      appointment: txResult.appointment,
      waitlistEntry: txResult.waitlistEntry,
      payment: paymentBundle?.payment ?? null,
      order: paymentBundle?.order ?? null,
      keyId: paymentBundle?.keyId ?? null,
    };
  }

  async function listMyWaitlist({ patientId, status, page = 1, limit = 20 }) {
    const filter = { patientId };
    if (status) {
      filter.status = status;
    }

    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      waitlistEntryModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
      waitlistEntryModel.countDocuments(filter),
    ]);

    const doctorIds = [...new Set(docs.map((doc) => String(doc.doctorId)))];
    const doctors =
      doctorIds.length > 0
        ? await doctorModel
            .find({ _id: { $in: doctorIds } })
            .select('name speciality timezone consultationFeeMinor currency acceptingBookings active deletedAt')
        : [];
    const doctorMap = new Map(doctors.map((d) => [String(d._id), d]));

    const items = docs.map((doc) => {
      const dr = doctorMap.get(String(doc.doctorId));
      const summary = dr
        ? {
            id: String(dr._id),
            name: dr.name,
            speciality: dr.speciality,
            timezone: dr.timezone ?? 'Asia/Kolkata',
            consultationFeeMinor: dr.consultationFeeMinor,
            currency: dr.currency ?? 'INR',
            acceptingBookings: Boolean(dr.acceptingBookings),
            removed: Boolean(dr.deletedAt || !dr.active),
          }
        : null;
      return toSafeWaitlistEntry(doc, summary);
    });

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  return {
    joinWaitlist,
    leaveWaitlist,
    claimWaitlistOffer,
    listMyWaitlist,
    offerFreedSlotTx,
    expireSingleOfferTx,
    expireAndAdvanceWaitlistOffers,
  };
}
