// Responsibility: Implement Admin doctor listing, creation with image upload + slot seeding, profile updates, and transactional soft delete.
// Input/Output: Validated admin commands/buffers -> safe admin doctor DTOs, soft-delete summaries, redacted audits, and notifications.
// Invariant: Zero secrets/passwordHash/tokenVersion leak; soft delete atomically disables login, blocks slots, and cancels future visits.

import mongoose from 'mongoose';
import Doctor from '../models/doctorModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Appointment from '../models/appointmentModel.js';
import Payment from '../models/paymentModel.js';
import Notification from '../models/notificationModel.js';
import WaitlistEntry from '../models/waitlistEntryModel.js';
import { canTransitionAppointment } from '../constants/appointmentStates.js';
import { hashPassword } from './authService.js';
import { createAuditService } from './auditService.js';
import { createAvailabilityService } from './availabilityService.js';
import { configureCloudinary, destroyImage, uploadSanitizedImage } from '../config/cloudinary.js';
import { escapeRegex } from '../controllers/doctorController.js';
import { normalizeEmail } from '../validators/common.js';
import { AppError } from '../utils/appError.js';

const SHARED_DEMO_DOCTOR_SUFFIX = '.demo@slotcare.example';

const DEFAULT_WEEKLY_HOURS = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  startTime: '09:00',
  endTime: '17:00',
  slotDurationMinutes: 30,
  breaks: [{ startTime: '13:00', endTime: '14:00' }],
}));

export function toSafeAdminDoctor(doc) {
  return {
    id: String(doc._id ?? doc.id),
    name: doc.name,
    email: doc.email,
    speciality: doc.speciality,
    qualifications: doc.qualifications ?? '',
    experienceYears: doc.experienceYears ?? 0,
    about: doc.about ?? '',
    consultationFeeMinor: doc.consultationFeeMinor,
    currency: doc.currency ?? 'INR',
    timezone: doc.timezone ?? 'Asia/Kolkata',
    address: {
      line1: doc.address?.line1 ?? '',
      line2: doc.address?.line2 ?? '',
      city: doc.address?.city ?? '',
      state: doc.address?.state ?? '',
      postalCode: doc.address?.postalCode ?? '',
    },
    profileImage: doc.profileImage ?? '',
    acceptingBookings: Boolean(doc.acceptingBookings),
    active: Boolean(doc.active),
    scheduleVersion: doc.scheduleVersion ?? 1,
    deletedAt: doc.deletedAt ?? null,
    deletionReason: doc.deletionReason ?? '',
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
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

async function runInTransaction(startSession, fn, maxAttempts = 2) {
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

export function createCloudinaryImageStorage(config) {
  let configured = false;
  const ensureConfigured = () => {
    if (!configured) {
      configureCloudinary(config);
      configured = true;
    }
  };

  return {
    async upload(buffer, { folder = 'slotcare/doctors' } = {}) {
      try {
        ensureConfigured();
      } catch (err) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Image upload service is not configured.',
          { cause: err },
        );
      }
      return uploadSanitizedImage(buffer, { folder });
    },
    async destroy(publicId) {
      if (!publicId) return { destroyed: false };
      try {
        ensureConfigured();
      } catch {
        return { destroyed: false };
      }
      return destroyImage(publicId);
    },
  };
}

export function createAdminDoctorService({
  config,
  doctorModel = Doctor,
  slotModel = AvailabilitySlot,
  appointmentModel = Appointment,
  paymentModel = Payment,
  notificationModel = Notification,
  waitlistEntryModel = WaitlistEntry,
  auditService = createAuditService(),
  availabilityService = createAvailabilityService({ doctorModel, slotModel, appointmentModel }),
  imageStorage = null,
  startSession = () => mongoose.startSession(),
  nowFn = () => new Date(),
} = {}) {
  const storage = imageStorage ?? createCloudinaryImageStorage(config);

  async function safeDestroyAsset(publicId) {
    if (!publicId) return;
    try {
      await storage.destroy(publicId);
    } catch {
      // Best-effort cleanup only; never mask the primary error or leak provider internals.
    }
  }

  async function listAdminDoctors({
    page = 1,
    limit = 20,
    q,
    speciality,
    includeDeleted = false,
  }) {
    const filter = {};
    if (!includeDeleted) {
      filter.deletedAt = null;
    }
    if (speciality) {
      filter.speciality = new RegExp(`^${escapeRegex(speciality)}$`, 'i');
    }
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { speciality: rx }];
    }

    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      doctorModel
        .find(filter)
        .select('+profileImagePublicId')
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit),
      doctorModel.countDocuments(filter),
    ]);

    return {
      items: docs.map(toSafeAdminDoctor),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async function createDoctor({ adminId, payload, imageBuffer, requestId }) {
    if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
      throw AppError.validationFailed(
        { image: ['A valid JPEG, PNG, or WebP doctor image is required.'] },
        'Doctor profile image is required.',
      );
    }

    const normalizedEmail = normalizeEmail(payload.email);

    // Check duplicate email (including soft-deleted records) BEFORE uploading to Cloudinary.
    const existing = await doctorModel.findOne({ email: normalizedEmail }).select('_id deletedAt');
    if (existing) {
      throw AppError.conflict(
        'EMAIL_ALREADY_EXISTS',
        existing.deletedAt
          ? 'A removed doctor account already uses this email address.'
          : 'A doctor account with this email address already exists.',
      );
    }

    const uploaded = await storage.upload(imageBuffer, { folder: 'slotcare/doctors' });
    const passwordHash = await hashPassword(payload.password);
    const schedule = payload.schedule ?? {
      weeklyHours: DEFAULT_WEEKLY_HOURS,
      leaveRanges: [],
    };
    const now = nowFn();

    try {
      return await runInTransaction(startSession, async (session) => {
        const docToCreate = {
          name: payload.name.trim(),
          email: normalizedEmail,
          passwordHash,
          role: 'DOCTOR',
          speciality: payload.speciality.trim(),
          qualifications: payload.qualifications.trim(),
          experienceYears: payload.experienceYears,
          consultationFeeMinor: payload.consultationFeeMinor,
          currency: payload.currency ?? 'INR',
          about: payload.about.trim(),
          profileImage: uploaded.secureUrl,
          profileImagePublicId: uploaded.publicId,
          address: {
            line1: payload.address?.line1 ?? '',
            line2: payload.address?.line2 ?? '',
            city: payload.address?.city ?? '',
            state: payload.address?.state ?? '',
            postalCode: payload.address?.postalCode ?? '',
          },
          active: true,
          acceptingBookings: true,
          timezone: payload.timezone ?? 'Asia/Kolkata',
          schedule,
          scheduleVersion: 1,
          tokenVersion: 1,
          deletedAt: null,
          deletedBy: null,
          deletionReason: '',
        };

        const createdList = await doctorModel.create([docToCreate], { session });
        const created = Array.isArray(createdList) ? createdList[0] : createdList;

        const slotSummary = await availabilityService.materializeDoctorSlots(created._id, {
          now,
          session,
        });

        await auditService.recordAuditEvent(
          {
            actorId: adminId,
            actorRole: 'ADMIN',
            entityType: 'doctor',
            entityId: created._id,
            action: 'DOCTOR_CREATED',
            safeBefore: null,
            safeAfter: {
              speciality: created.speciality,
              consultationFeeMinor: created.consultationFeeMinor,
              currency: created.currency,
              timezone: created.timezone,
              slotsUpserted: slotSummary?.upsertedCount ?? 0,
            },
            requestId,
          },
          { session },
        );

        return {
          doctor: toSafeAdminDoctor(created),
          slotsUpserted: slotSummary?.upsertedCount ?? 0,
        };
      });
    } catch (err) {
      await safeDestroyAsset(uploaded.publicId);
      if (err?.code === 11000) {
        throw AppError.conflict(
          'EMAIL_ALREADY_EXISTS',
          'A doctor account with this email address already exists.',
          { cause: err },
        );
      }
      throw err;
    }
  }

  async function updateDoctor({ adminId, doctorId, updates, imageBuffer = null, requestId }) {
    const existing = await doctorModel.findOne({ _id: doctorId, deletedAt: null });
    if (!existing) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
    }

    const setFields = {};
    const changedFields = [];

    for (const field of [
      'name',
      'speciality',
      'qualifications',
      'experienceYears',
      'about',
      'consultationFeeMinor',
      'currency',
      'timezone',
    ]) {
      if (updates[field] !== undefined) {
        setFields[field] = updates[field];
        changedFields.push(field);
      }
    }

    if (updates.address && typeof updates.address === 'object') {
      for (const addrKey of ['line1', 'line2', 'city', 'state', 'postalCode']) {
        if (updates.address[addrKey] !== undefined) {
          setFields[`address.${addrKey}`] = updates.address[addrKey];
          changedFields.push(`address.${addrKey}`);
        }
      }
    }

    if (changedFields.length === 0 && !imageBuffer) {
      throw AppError.validationFailed(
        { body: ['Provide at least one editable field or replacement image.'] },
        'No doctor fields to update.',
      );
    }

    let uploaded = null;
    if (Buffer.isBuffer(imageBuffer) && imageBuffer.length > 0) {
      uploaded = await storage.upload(imageBuffer, { folder: 'slotcare/doctors' });
      setFields.profileImage = uploaded.secureUrl;
      setFields.profileImagePublicId = uploaded.publicId;
      changedFields.push('profileImage');
    }

    const oldPublicId = existing.profileImagePublicId || '';

    try {
      const updated = await runInTransaction(startSession, async (session) => {
        const doc = await doctorModel.findOneAndUpdate(
          { _id: doctorId, deletedAt: null },
          { $set: setFields },
          { returnDocument: 'after', session },
        );

        if (!doc) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
        }

        await auditService.recordAuditEvent(
          {
            actorId: adminId,
            actorRole: 'ADMIN',
            entityType: 'doctor',
            entityId: doc._id,
            action: 'DOCTOR_UPDATED',
            safeBefore: null,
            safeAfter: { changedFields: [...new Set(changedFields)] },
            requestId,
          },
          { session },
        );

        return doc;
      });

      if (uploaded && oldPublicId && oldPublicId !== uploaded.publicId) {
        await safeDestroyAsset(oldPublicId);
      }

      return { doctor: toSafeAdminDoctor(updated) };
    } catch (err) {
      if (uploaded) {
        await safeDestroyAsset(uploaded.publicId);
      }
      throw err;
    }
  }

  async function softDeleteDoctor({ adminId, actorRole = 'ADMIN', doctorId, reason = '', requestId }) {
    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    const cancelReason = trimmedReason || 'Doctor removed from clinic';

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();

      const existing = await attachSession(doctorModel.findById(doctorId), session);
      if (!existing) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
      }
      if (existing.deletedAt !== null && existing.deletedAt !== undefined) {
        throw AppError.conflict(
          'DOCTOR_ALREADY_REMOVED',
          'This doctor has already been removed from the clinic.',
        );
      }

      const isSharedDemoDoctor =
        typeof existing.email === 'string' &&
        existing.email.toLowerCase().endsWith(SHARED_DEMO_DOCTOR_SUFFIX);
      if (config?.demoProtectSharedDoctors && actorRole === 'ADMIN' && isSharedDemoDoctor) {
        throw AppError.forbidden(
          'DEMO_ACTION_RESTRICTED',
          'Shared demo doctors cannot be deleted in the public sandbox. You can pause or edit them, or add and delete a new doctor.',
        );
      }

      const updatedDoctor = await doctorModel.findOneAndUpdate(
        { _id: existing._id, deletedAt: null },
        {
          $set: {
            active: false,
            acceptingBookings: false,
            deletedAt: now,
            deletedBy: adminId,
            deletionReason: trimmedReason,
          },
          $inc: { tokenVersion: 1 },
        },
        { returnDocument: 'after', session },
      );

      if (!updatedDoctor) {
        throw AppError.conflict(
          'DOCTOR_ALREADY_REMOVED',
          'This doctor has already been removed from the clinic.',
        );
      }

      // Block all future unbooked AVAILABLE and OFFERED slots (never delete slot history).
      const availableBlockedRes = await slotModel.updateMany(
        {
          doctorId: existing._id,
          startAt: { $gte: now },
          status: { $in: ['AVAILABLE', 'OFFERED'] },
        },
        {
          $set: {
            status: 'BLOCKED',
            heldByPatientId: null,
            holdExpiresAt: null,
            offeredToPatientId: null,
            offeredWaitlistEntryId: null,
            offerExpiresAt: null,
          },
        },
        { session },
      );
      let blockedSlotsCount = availableBlockedRes?.modifiedCount ?? 0;

      // Cancel all active WAITING/OFFERED waitlist entries for this doctor without offering freed slots.
      const waitlistCancelledRes = await waitlistEntryModel.updateMany(
        {
          doctorId: existing._id,
          status: { $in: ['WAITING', 'OFFERED'] },
        },
        {
          $set: {
            status: 'CANCELLED_DOCTOR_REMOVED',
            cancelledAt: now,
            offeredSlotId: null,
            offeredSlotStartAt: null,
            offeredSlotEndAt: null,
            offerExpiresAt: null,
          },
        },
        { session },
      );
      const cancelledWaitlistCount = waitlistCancelledRes?.modifiedCount ?? 0;

      // Cancel all unresolved HELD rows (future or expired) and all future CONFIRMED visits.
      const [heldAppts, futureConfirmedAppts, unresolvedPastConfirmedCount] = await Promise.all([
        attachSession(
          appointmentModel.find({
            doctorId: existing._id,
            deletedAt: null,
            status: 'HELD',
          }),
          session,
        ),
        attachSession(
          appointmentModel.find({
            doctorId: existing._id,
            deletedAt: null,
            status: 'CONFIRMED',
            startAt: { $gte: now },
          }),
          session,
        ),
        attachSession(
          appointmentModel.countDocuments({
            doctorId: existing._id,
            deletedAt: null,
            status: 'CONFIRMED',
            startAt: { $lt: now },
          }),
          session,
        ),
      ]);

      let cancelledHeldCount = 0;
      let cancelledConfirmedCount = 0;
      let refundPendingCount = 0;

      const toCancel = [...heldAppts, ...futureConfirmedAppts];

      for (const appt of toCancel) {
        if (
          !canTransitionAppointment({
            from: appt.status,
            to: 'CANCELLED',
            actorRole: 'ADMIN',
          })
        ) {
          throw AppError.conflict(
            'INVALID_STATE_TRANSITION',
            'Unable to cancel an appointment during doctor removal.',
          );
        }

        const wasPaid = appt.paymentStatus === 'PAID';
        let nextPaymentStatus = appt.paymentStatus;
        if (wasPaid) {
          nextPaymentStatus = 'REFUND_PENDING';
        } else if (appt.paymentStatus === 'PENDING') {
          nextPaymentStatus = 'NOT_REQUIRED';
        }

        const cancelledAppt = await appointmentModel.findOneAndUpdate(
          {
            _id: appt._id,
            status: appt.status,
            statusVersion: appt.statusVersion,
          },
          {
            $set: {
              status: 'CANCELLED',
              paymentStatus: nextPaymentStatus,
              cancellation: {
                cancelledByRole: 'ADMIN',
                reason: cancelReason,
                cancelledAt: now,
              },
            },
            $inc: { statusVersion: 1 },
            $unset: { activeReservationKey: 1 },
          },
          { returnDocument: 'after', session },
        );

        if (!cancelledAppt) {
          throw AppError.conflict(
            'INVALID_STATE_TRANSITION',
            'Concurrent appointment update detected. Please retry doctor removal.',
          );
        }

        // Move linked slot to BLOCKED (never back to AVAILABLE).
        const linkedSlotRes = await slotModel.updateOne(
          {
            _id: appt.slotId,
            doctorId: existing._id,
            status: { $ne: 'BLOCKED' },
          },
          {
            $set: {
              status: 'BLOCKED',
              heldByPatientId: null,
              holdExpiresAt: null,
            },
          },
          { session },
        );
        blockedSlotsCount += linkedSlotRes?.modifiedCount ?? 0;

        if (wasPaid) {
          await paymentModel.updateMany(
            { appointmentId: appt._id, status: 'CAPTURED' },
            { $set: { status: 'REFUND_PENDING' } },
            { session },
          );
          refundPendingCount += 1;
        }
        // Unpaid CREATED payments are intentionally left untouched because paymentModel status enum
        // does not include CANCELLED/SUPERSEDED. A late Razorpay payment.captured webhook is already
        // routed to REFUND_PENDING without confirming the appointment or unblocking the slot.

        if (appt.status === 'HELD') {
          cancelledHeldCount += 1;
        } else if (appt.status === 'CONFIRMED') {
          cancelledConfirmedCount += 1;
        }

        const notifBody = wasPaid
          ? 'Your upcoming appointment was cancelled because the doctor is no longer available. A refund review has been queued.'
          : 'Your upcoming appointment was cancelled because the doctor is no longer available. Please book with another specialist.';

        await notificationModel.updateOne(
          { dedupeKey: `doctor_removed_cancel:${appt._id}` },
          {
            $setOnInsert: {
              recipientId: appt.patientId,
              recipientRole: 'PATIENT',
              type: 'APPOINTMENT_CANCELLED',
              appointmentId: appt._id,
              title: 'Appointment cancelled',
              body: notifBody,
              dedupeKey: `doctor_removed_cancel:${appt._id}`,
              deliveryStatus: 'PERSISTED',
              readAt: null,
            },
          },
          { upsert: true, session },
        );
      }

      const summary = {
        cancelledHeldCount,
        cancelledConfirmedCount,
        refundPendingCount,
        blockedSlotsCount,
        cancelledWaitlistCount,
        unresolvedPastConfirmedCount,
      };

      await auditService.recordAuditEvent(
        {
          actorId: adminId,
          actorRole: 'ADMIN',
          entityType: 'doctor',
          entityId: existing._id,
          action: 'DOCTOR_SOFT_DELETED',
          safeBefore: {
            active: Boolean(existing.active),
            acceptingBookings: Boolean(existing.acceptingBookings),
          },
          safeAfter: {
            active: false,
            acceptingBookings: false,
            deleted: true,
            ...summary,
          },
          requestId,
        },
        { session },
      );

      return {
        doctor: toSafeAdminDoctor(updatedDoctor),
        summary,
      };
    });
  }

  async function setDoctorAvailability({ doctorId, acceptingBookings, adminId, requestId }) {
    return runInTransaction(startSession, async (session) => {
      const existing = await attachSession(doctorModel.findById(doctorId), session);
      if (!existing) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
      }
      if (existing.deletedAt !== null && existing.deletedAt !== undefined) {
        throw AppError.conflict(
          'DOCTOR_ALREADY_REMOVED',
          'Cannot change booking availability for a removed doctor.',
        );
      }
      if (!existing.active) {
        throw AppError.conflict(
          'DOCTOR_INACTIVE',
          'Cannot change booking availability for a disabled doctor account.',
        );
      }

      const previousAcceptingBookings = Boolean(existing.acceptingBookings);
      if (previousAcceptingBookings === acceptingBookings) {
        return {
          doctor: toSafeAdminDoctor(existing),
          changed: false,
        };
      }

      const updated = await doctorModel.findOneAndUpdate(
        { _id: existing._id, active: true, deletedAt: null },
        { $set: { acceptingBookings } },
        { returnDocument: 'after', session },
      );

      if (!updated) {
        throw AppError.conflict(
          'DOCTOR_ALREADY_REMOVED',
          'Cannot change booking availability for this doctor.',
        );
      }

      await auditService.recordAuditEvent(
        {
          actorId: adminId,
          actorRole: 'ADMIN',
          entityType: 'doctor',
          entityId: updated._id,
          action: 'DOCTOR_AVAILABILITY_UPDATED',
          safeBefore: { acceptingBookings: previousAcceptingBookings },
          safeAfter: {
            doctorId: String(updated._id),
            previousAcceptingBookings,
            acceptingBookings,
          },
          requestId,
        },
        { session },
      );

      return {
        doctor: toSafeAdminDoctor(updated),
        changed: true,
      };
    });
  }

  return {
    listAdminDoctors,
    createDoctor,
    updateDoctor,
    setDoctorAvailability,
    softDeleteDoctor,
  };
}
