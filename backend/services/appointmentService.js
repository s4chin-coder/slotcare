// Responsibility: Execute atomic slot booking, lazy expired-hold reclamation, cancellation, rescheduling, and scoped appointment reads.
// Input/Output: Validated actor/slot/appointment commands -> transactional state updates, audit events, and safe appointment projections.
// Invariant: One active reservation per doctor/time via conditional AvailabilitySlot write + partial unique index; server computes fee/status.

import mongoose from 'mongoose';
import Appointment from '../models/appointmentModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Doctor from '../models/doctorModel.js';
import User from '../models/userModel.js';
import { canTransitionAppointment } from '../constants/appointmentStates.js';
import { createAuditService, hashRequestPayload } from './auditService.js';
import { AppError } from '../utils/appError.js';

const MS_PER_MINUTE = 60_000;

export function buildReservationKey(doctorId, startAt) {
  return `${String(doctorId)}:${new Date(startAt).toISOString()}`;
}

export function toSafeAppointment(doc) {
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

function buildSafeBookingSummary(doc, holdExpiresAt) {
  const id = String(doc._id ?? doc.id);
  return {
    id,
    appointmentId: id,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    slotId: String(doc.slotId),
    startAt: new Date(doc.startAt).toISOString(),
    endAt: new Date(doc.endAt).toISOString(),
    timezone: doc.timezone,
    feeMinor: doc.feeMinor,
    currency: doc.currency,
    holdExpiresAt: holdExpiresAt ? new Date(holdExpiresAt).toISOString() : null,
  };
}

export function createAppointmentService({
  appointmentModel = Appointment,
  slotModel = AvailabilitySlot,
  doctorModel = Doctor,
  userModel = User,
  auditService = createAuditService(),
  waitlistService = null,
  defaultOfferTtlMinutes = 30,
  startSession = () => mongoose.startSession(),
  nowFn = () => new Date(),
} = {}) {
  async function assertSlotNotOffered({ doctorId, startAt, scheduleVersion, session }) {
    const offeredSlot = await attachSession(
      slotModel
        .findOne({
          doctorId,
          startAt,
          scheduleVersion,
          status: 'OFFERED',
        })
        .select('_id'),
      session,
    );
    if (offeredSlot) {
      throw AppError.conflict(
        'SLOT_OFFERED',
        'This slot is currently reserved for a waitlisted patient.',
      );
    }
  }
  async function reclaimExpiredPriorAppointment({ prevAppointmentId, now, requestId, session }) {
    const priorCancelled = await appointmentModel.findOneAndUpdate(
      { _id: prevAppointmentId, status: 'HELD', paymentStatus: { $ne: 'PAID' } },
      {
        $set: {
          status: 'CANCELLED',
          paymentStatus: 'NOT_REQUIRED',
          cancellation: {
            cancelledByRole: 'SYSTEM',
            reason: 'HOLD_EXPIRED_RECLAIMED',
            cancelledAt: now,
          },
        },
        $inc: { statusVersion: 1 },
        $unset: { activeReservationKey: 1 },
      },
      { returnDocument: 'after', session },
    );

    if (!priorCancelled) {
      const priorDoc = await attachSession(
        appointmentModel.findOne({ _id: prevAppointmentId }),
        session,
      );
      if (priorDoc && (priorDoc.paymentStatus === 'PAID' || priorDoc.status === 'CONFIRMED')) {
        throw AppError.conflict('SLOT_UNAVAILABLE', 'Selected slot is no longer available.');
      }
      return;
    }

    await auditService.recordAuditEvent(
      {
        actorId: null,
        actorRole: 'SYSTEM',
        entityType: 'appointment',
        entityId: prevAppointmentId,
        action: 'HOLD_EXPIRED_RECLAIMED',
        safeBefore: { status: 'HELD' },
        safeAfter: { status: 'CANCELLED' },
        requestId,
      },
      { session },
    );
  }

  async function reserveSlotAtomically({
    patientId,
    doctorId,
    startAt,
    idempotencyKey,
    requestId,
    holdMinutes = 10,
  }) {
    const startDate = new Date(startAt);
    const requestHash = hashRequestPayload({
      doctorId: String(doctorId),
      startAt: startDate.toISOString(),
    });

    try {
      return await runInTransaction(startSession, async (session) => {
        const now = nowFn();
        const holdExpiresAt = new Date(now.getTime() + holdMinutes * MS_PER_MINUTE);

        const idem = await auditService.findOrReserveKey({
          actorId: patientId,
          route: 'POST /api/v1/appointments',
          key: idempotencyKey,
          requestHash,
          session,
        });

        if (idem.replayed) {
          return {
            replayed: true,
            statusCode: idem.responseStatus,
            appointment: idem.responseBody,
          };
        }

        const doctor = await attachSession(
          doctorModel.findOne({
            _id: doctorId,
            active: true,
            deletedAt: null,
          }),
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
          userModel.findOne({
            _id: patientId,
            active: true,
            deletedAt: null,
          }),
          session,
        );
        if (!patient) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Patient account not found.');
        }

        if (startDate.getTime() <= now.getTime()) {
          throw AppError.validationFailed(
            { startAt: ['Selected slot must be in the future.'] },
            'Selected slot must be in the future.',
          );
        }

        const feeMinor = doctor.consultationFeeMinor;
        const currency = doctor.currency;

        const claimedSlot = await slotModel.findOneAndUpdate(
          {
            doctorId: doctor._id,
            startAt: startDate,
            scheduleVersion: doctor.scheduleVersion,
            $or: [
              { status: 'AVAILABLE' },
              { status: 'HELD', holdExpiresAt: { $lte: now } },
            ],
          },
          {
            $set: {
              status: 'HELD',
              heldByPatientId: patientId,
              holdExpiresAt,
            },
          },
          { returnDocument: 'before', session },
        );

        if (!claimedSlot) {
          await assertSlotNotOffered({
            doctorId: doctor._id,
            startAt: startDate,
            scheduleVersion: doctor.scheduleVersion,
            session,
          });
          throw AppError.conflict('SLOT_UNAVAILABLE', 'Selected slot is no longer available.');
        }

        if (claimedSlot.status === 'HELD' && claimedSlot.appointmentId) {
          await reclaimExpiredPriorAppointment({
            prevAppointmentId: claimedSlot.appointmentId,
            now,
            requestId,
            session,
          });
        }

        const newDoc = {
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
        };

        const createdList = await appointmentModel.create([newDoc], { session });
        const created = Array.isArray(createdList) ? createdList[0] : createdList;

        await slotModel.updateOne(
          { _id: claimedSlot._id },
          { $set: { appointmentId: created._id } },
          { session },
        );

        await auditService.recordAuditEvent(
          {
            actorId: patientId,
            actorRole: 'PATIENT',
            entityType: 'appointment',
            entityId: created._id,
            action: 'APPOINTMENT_HELD',
            safeBefore: { status: claimedSlot.status },
            safeAfter: { status: 'HELD', feeMinor, currency },
            requestId,
          },
          { session },
        );

        const cachedSummary = buildSafeBookingSummary(created, holdExpiresAt);
        await auditService.finalizeIdempotencyKey({
          id: idem.record._id,
          status: 201,
          responseReference: String(created._id),
          responseBody: cachedSummary,
          session,
        });

        return {
          replayed: false,
          statusCode: 201,
          appointment: {
            ...toSafeAppointment(created),
            holdExpiresAt,
          },
        };
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw AppError.conflict('SLOT_UNAVAILABLE', 'Selected slot is no longer available.', {
          cause: err,
        });
      }
      throw err;
    }
  }

  async function cancelAppointment({
    actorId,
    actorRole,
    appointmentId,
    reason = '',
    idempotencyKey = null,
    requestId,
    cancellationWindowMinutes = 120,
    offerTtlMinutes = defaultOfferTtlMinutes,
  }) {
    const trimmedReason = String(reason ?? '').trim();
    const route = `POST /api/v1/appointments/${appointmentId}/cancel`;
    const requestHash = hashRequestPayload({
      appointmentId: String(appointmentId),
      reason: trimmedReason,
    });

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();
      let idem = null;

      if (idempotencyKey) {
        idem = await auditService.findOrReserveKey({
          actorId,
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
          };
        }
      }

      const appointment = await attachSession(
        appointmentModel.findOne({ _id: appointmentId, deletedAt: null }),
        session,
      );
      if (!appointment) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
      }

      if (actorRole === 'PATIENT' && String(appointment.patientId) !== String(actorId)) {
        throw AppError.forbidden('FORBIDDEN', 'You do not have permission to cancel this appointment.');
      }
      if (actorRole === 'DOCTOR' && String(appointment.doctorId) !== String(actorId)) {
        throw AppError.forbidden('FORBIDDEN', 'You do not have permission to cancel this appointment.');
      }

      if (!canTransitionAppointment({ from: appointment.status, to: 'CANCELLED', actorRole })) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be cancelled in its current state.',
        );
      }

      if ((actorRole === 'DOCTOR' || actorRole === 'ADMIN') && !trimmedReason) {
        throw AppError.validationFailed(
          { reason: ['Reason is required.'] },
          'A cancellation reason is required.',
        );
      }

      if (
        actorRole === 'PATIENT' &&
        appointment.status === 'CONFIRMED' &&
        new Date(appointment.startAt).getTime() - now.getTime() <
          cancellationWindowMinutes * MS_PER_MINUTE
      ) {
        throw new AppError({
          statusCode: 422,
          code: 'CANCELLATION_WINDOW_PASSED',
          publicMessage: 'Cancellation window has passed. Contact clinic support for assistance.',
        });
      }

      let nextPaymentStatus = appointment.paymentStatus;
      if (appointment.paymentStatus === 'PAID') {
        nextPaymentStatus = 'REFUND_PENDING';
      } else if (appointment.paymentStatus === 'PENDING') {
        nextPaymentStatus = 'NOT_REQUIRED';
      }

      const updated = await appointmentModel.findOneAndUpdate(
        {
          _id: appointment._id,
          status: appointment.status,
          statusVersion: appointment.statusVersion,
        },
        {
          $set: {
            status: 'CANCELLED',
            paymentStatus: nextPaymentStatus,
            cancellation: {
              cancelledByRole: actorRole,
              reason: trimmedReason,
              cancelledAt: now,
            },
          },
          $inc: { statusVersion: 1 },
          $unset: { activeReservationKey: 1 },
        },
        { returnDocument: 'after', session },
      );

      if (!updated) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be cancelled in its current state.',
        );
      }

      const slotToFree = await attachSession(
        slotModel.findOne({
          _id: appointment.slotId,
          appointmentId: appointment._id,
          status: { $in: ['HELD', 'BOOKED'] },
          startAt: { $gt: now },
        }),
        session,
      );

      if (slotToFree) {
        if (waitlistService && typeof waitlistService.offerFreedSlotTx === 'function') {
          await waitlistService.offerFreedSlotTx({
            slotId: slotToFree._id,
            doctorId: appointment.doctorId,
            now,
            session,
            offerTtlMinutes,
            source: 'cancellation',
            requestId,
          });
        } else {
          await slotModel.updateOne(
            {
              _id: slotToFree._id,
              appointmentId: appointment._id,
              status: { $in: ['HELD', 'BOOKED'] },
            },
            {
              $set: {
                status: 'AVAILABLE',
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
      }

      await auditService.recordAuditEvent(
        {
          actorId,
          actorRole,
          entityType: 'appointment',
          entityId: appointment._id,
          action: 'APPOINTMENT_CANCELLED',
          safeBefore: {
            status: appointment.status,
            paymentStatus: appointment.paymentStatus,
          },
          safeAfter: {
            status: 'CANCELLED',
            paymentStatus: nextPaymentStatus,
            cancelledByRole: actorRole,
          },
          requestId,
        },
        { session },
      );

      const safeResult = toSafeAppointment(updated);
      if (idem) {
        await auditService.finalizeIdempotencyKey({
          id: idem.record._id,
          status: 200,
          responseReference: String(updated._id),
          responseBody: {
            appointmentId: String(updated._id),
            status: updated.status,
            paymentStatus: updated.paymentStatus,
          },
          session,
        });
      }

      return {
        replayed: false,
        statusCode: 200,
        appointment: safeResult,
      };
    });
  }

  async function rescheduleAppointment({
    patientId,
    appointmentId,
    targetStartAt,
    idempotencyKey,
    requestId,
    cancellationWindowMinutes = 120,
    offerTtlMinutes = defaultOfferTtlMinutes,
  }) {
    const targetDate = new Date(targetStartAt);
    const route = `POST /api/v1/appointments/${appointmentId}/reschedule`;
    const requestHash = hashRequestPayload({
      appointmentId: String(appointmentId),
      targetStartAt: targetDate.toISOString(),
    });

    try {
      return await runInTransaction(startSession, async (session) => {
        const now = nowFn();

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
          };
        }

        const appointment = await attachSession(
          appointmentModel.findOne({ _id: appointmentId, deletedAt: null }),
          session,
        );
        if (!appointment) {
          throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
        }

        if (String(appointment.patientId) !== String(patientId)) {
          throw AppError.forbidden(
            'FORBIDDEN',
            'You do not have permission to reschedule this appointment.',
          );
        }

        if (appointment.status !== 'CONFIRMED') {
          throw AppError.conflict(
            'INVALID_STATE_TRANSITION',
            'Only confirmed appointments can be rescheduled.',
          );
        }

        if (
          new Date(appointment.startAt).getTime() - now.getTime() <
          cancellationWindowMinutes * MS_PER_MINUTE
        ) {
          throw new AppError({
            statusCode: 422,
            code: 'CANCELLATION_WINDOW_PASSED',
            publicMessage: 'Reschedule window has passed. Contact clinic support for assistance.',
          });
        }

        if (
          targetDate.getTime() <= now.getTime() ||
          targetDate.getTime() === new Date(appointment.startAt).getTime()
        ) {
          throw AppError.validationFailed(
            { targetStartAt: ['Target slot must be a different future time.'] },
            'Target slot must be a different future time.',
          );
        }

        const doctor = await attachSession(
          doctorModel.findOne({
            _id: appointment.doctorId,
            active: true,
            deletedAt: null,
          }),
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

        const claimedTarget = await slotModel.findOneAndUpdate(
          {
            doctorId: appointment.doctorId,
            startAt: targetDate,
            scheduleVersion: doctor.scheduleVersion,
            $or: [
              { status: 'AVAILABLE' },
              { status: 'HELD', holdExpiresAt: { $lte: now } },
            ],
          },
          {
            $set: {
              status: 'BOOKED',
              appointmentId: appointment._id,
              heldByPatientId: null,
              holdExpiresAt: null,
            },
          },
          { returnDocument: 'before', session },
        );

        if (!claimedTarget) {
          await assertSlotNotOffered({
            doctorId: appointment.doctorId,
            startAt: targetDate,
            scheduleVersion: doctor.scheduleVersion,
            session,
          });
          throw AppError.conflict('SLOT_UNAVAILABLE', 'Selected slot is no longer available.');
        }

        if (
          claimedTarget.status === 'HELD' &&
          claimedTarget.appointmentId &&
          String(claimedTarget.appointmentId) !== String(appointment._id)
        ) {
          await reclaimExpiredPriorAppointment({
            prevAppointmentId: claimedTarget.appointmentId,
            now,
            requestId,
            session,
          });
        }

        const oldSlotId = appointment.slotId;
        const oldStartAt = appointment.startAt;

        const updated = await appointmentModel.findOneAndUpdate(
          {
            _id: appointment._id,
            status: 'CONFIRMED',
            statusVersion: appointment.statusVersion,
          },
          {
            $set: {
              slotId: claimedTarget._id,
              startAt: claimedTarget.startAt,
              endAt: claimedTarget.endAt,
              timezone: claimedTarget.timezone,
              activeReservationKey: buildReservationKey(appointment.doctorId, claimedTarget.startAt),
            },
            $inc: { statusVersion: 1 },
          },
          { returnDocument: 'after', session },
        );

        if (!updated) {
          throw AppError.conflict(
            'INVALID_STATE_TRANSITION',
            'This appointment cannot be rescheduled in its current state.',
          );
        }

        const oldSlotToFree = await attachSession(
          slotModel.findOne({
            _id: oldSlotId,
            appointmentId: appointment._id,
            status: 'BOOKED',
            startAt: { $gt: now },
          }),
          session,
        );

        if (oldSlotToFree) {
          if (waitlistService && typeof waitlistService.offerFreedSlotTx === 'function') {
            await waitlistService.offerFreedSlotTx({
              slotId: oldSlotToFree._id,
              doctorId: appointment.doctorId,
              now,
              session,
              offerTtlMinutes,
              source: 'reschedule',
              requestId,
            });
          } else {
            await slotModel.updateOne(
              {
                _id: oldSlotToFree._id,
                appointmentId: appointment._id,
                status: 'BOOKED',
              },
              {
                $set: {
                  status: 'AVAILABLE',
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
        }

        await auditService.recordAuditEvent(
          {
            actorId: patientId,
            actorRole: 'PATIENT',
            entityType: 'appointment',
            entityId: appointment._id,
            action: 'APPOINTMENT_RESCHEDULED',
            safeBefore: {
              startAt: new Date(oldStartAt).toISOString(),
              slotId: String(oldSlotId),
            },
            safeAfter: {
              startAt: new Date(claimedTarget.startAt).toISOString(),
              slotId: String(claimedTarget._id),
            },
            requestId,
          },
          { session },
        );

        await auditService.finalizeIdempotencyKey({
          id: idem.record._id,
          status: 200,
          responseReference: String(updated._id),
          responseBody: {
            appointmentId: String(updated._id),
            status: updated.status,
            slotId: String(updated.slotId),
            startAt: new Date(updated.startAt).toISOString(),
            endAt: new Date(updated.endAt).toISOString(),
          },
          session,
        });

        return {
          replayed: false,
          statusCode: 200,
          appointment: toSafeAppointment(updated),
        };
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw AppError.conflict('SLOT_UNAVAILABLE', 'Selected slot is no longer available.', {
          cause: err,
        });
      }
      throw err;
    }
  }

  async function listScopedAppointments(baseFilter, { status, page = 1, limit = 10 }) {
    const filter = { ...baseFilter, deletedAt: null };
    if (status) {
      filter.status = status;
    }

    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      appointmentModel.find(filter).sort({ startAt: -1 }).skip(skip).limit(limit),
      appointmentModel.countDocuments(filter),
    ]);

    return {
      items: docs.map(toSafeAppointment),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async function listPatientAppointments({ patientId, status, page = 1, limit = 10 }) {
    return listScopedAppointments({ patientId }, { status, page, limit });
  }

  async function listDoctorAppointments({ doctorId, status, page = 1, limit = 10 }) {
    return listScopedAppointments({ doctorId }, { status, page, limit });
  }

  async function getAppointmentDetail({ actorId, actorRole, appointmentId }) {
    const appointment = await appointmentModel.findOne({ _id: appointmentId, deletedAt: null });
    if (!appointment) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
    }

    if (actorRole === 'PATIENT' && String(appointment.patientId) !== String(actorId)) {
      throw AppError.forbidden('FORBIDDEN', 'You do not have permission to view this appointment.');
    }
    if (actorRole === 'DOCTOR' && String(appointment.doctorId) !== String(actorId)) {
      throw AppError.forbidden('FORBIDDEN', 'You do not have permission to view this appointment.');
    }

    return toSafeAppointment(appointment);
  }

  return {
    reserveSlotAtomically,
    cancelAppointment,
    rescheduleAppointment,
    listPatientAppointments,
    listDoctorAppointments,
    getAppointmentDetail,
  };
}
