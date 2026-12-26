// Responsibility: Manage consultation completion, no-show transitions, versioned prescriptions, audit views, and MongoDB analytics.
// Input/Output: Validated actor/appointment/range commands -> transactional updates, prescriptions, and aggregated metrics.
// Invariant: Zero clinical text enters audits or notifications; aggregate() explicitly casts ObjectIds; rates never divide by zero.

import mongoose from 'mongoose';
import Appointment from '../models/appointmentModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Doctor from '../models/doctorModel.js';
import User from '../models/userModel.js';
import Payment from '../models/paymentModel.js';
import Prescription from '../models/prescriptionModel.js';
import AuditEvent from '../models/auditEventModel.js';
import { escapeRegex } from '../controllers/doctorController.js';
import {
  APPOINTMENT_STATUSES,
  canTransitionAppointment,
} from '../constants/appointmentStates.js';
import { createAuditService } from './auditService.js';
import { AppError } from '../utils/appError.js';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const MAX_ANALYTICS_SPAN_DAYS = 366;

export function toSafePrescription(doc) {
  return {
    id: String(doc._id ?? doc.id),
    appointmentId: String(doc.appointmentId),
    patientId: String(doc.patientId),
    doctorId: String(doc.doctorId),
    diagnosisFreeText: doc.diagnosisFreeText ?? '',
    notes: doc.notes ?? '',
    medicines: (doc.medicines ?? []).map((med) => ({
      name: med.name,
      dosage: med.dosage,
      frequency: med.frequency,
      duration: med.duration,
      instructions: med.instructions ?? '',
    })),
    issuedAt: doc.issuedAt,
    revision: doc.revision,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

export function toSafeAuditEvent(doc) {
  return {
    id: String(doc._id ?? doc.id),
    actorId: doc.actorId ? String(doc.actorId) : null,
    actorRole: doc.actorRole,
    entityType: doc.entityType,
    entityId: String(doc.entityId),
    action: doc.action,
    safeBefore: doc.safeBefore ?? null,
    safeAfter: doc.safeAfter ?? null,
    requestId: doc.requestId,
    createdAt: doc.createdAt ?? null,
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

function validateAnalyticsRange(from, to) {
  const fromDate = new Date(from);
  const toDate = new Date(to);
  if (
    Number.isNaN(fromDate.getTime()) ||
    Number.isNaN(toDate.getTime()) ||
    toDate.getTime() <= fromDate.getTime() ||
    toDate.getTime() - fromDate.getTime() > MAX_ANALYTICS_SPAN_DAYS * MS_PER_DAY
  ) {
    throw AppError.validationFailed(
      { range: [`Analytics range must be valid and at most ${MAX_ANALYTICS_SPAN_DAYS} days.`] },
      'Invalid analytics date range.',
    );
  }
  return { fromDate, toDate };
}

function toRate(numerator, denominator) {
  if (!denominator) {
    return 0;
  }
  return Number((numerator / denominator).toFixed(4));
}

function summarizeAppointmentStatusGroups(groups) {
  const byStatus = {};
  for (const status of APPOINTMENT_STATUSES) {
    byStatus[status] = 0;
  }
  let total = 0;
  for (const row of groups ?? []) {
    if (row && typeof row._id === 'string' && Object.hasOwn(byStatus, row._id)) {
      byStatus[row._id] = row.count ?? 0;
    }
    total += row?.count ?? 0;
  }
  return {
    total,
    byStatus,
    completionRate: toRate(byStatus.COMPLETED, total),
    cancellationRate: toRate(byStatus.CANCELLED, total),
    noShowRate: toRate(byStatus.NO_SHOW, total),
  };
}

function summarizeAppointmentRevenueGroups(groups) {
  const summary = {
    paidMinor: 0,
    refundPendingMinor: 0,
    refundedMinor: 0,
    pendingMinor: 0,
  };
  for (const row of groups ?? []) {
    const amount = row?.totalMinor ?? 0;
    if (row?._id === 'PAID') summary.paidMinor = amount;
    else if (row?._id === 'REFUND_PENDING') summary.refundPendingMinor = amount;
    else if (row?._id === 'REFUNDED') summary.refundedMinor = amount;
    else if (row?._id === 'PENDING') summary.pendingMinor = amount;
  }
  return summary;
}

function summarizeProviderPaymentGroups(groups) {
  const summary = {
    capturedMinor: 0,
    refundPendingMinor: 0,
    refundedMinor: 0,
  };
  for (const row of groups ?? []) {
    const amount = row?.totalMinor ?? 0;
    if (row?._id === 'CAPTURED') summary.capturedMinor = amount;
    else if (row?._id === 'REFUND_PENDING') summary.refundPendingMinor = amount;
    else if (row?._id === 'REFUNDED') summary.refundedMinor = amount;
  }
  return summary;
}

function safeAppointmentOutcome(doc) {
  return {
    id: String(doc._id ?? doc.id),
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    statusVersion: doc.statusVersion,
    ...(doc.noShowReason ? { noShowReason: doc.noShowReason } : {}),
    startAt: doc.startAt,
    endAt: doc.endAt,
    doctorId: String(doc.doctorId),
    patientId: String(doc.patientId),
  };
}

export function createConsultationAnalyticsService({
  appointmentModel = Appointment,
  slotModel = AvailabilitySlot,
  doctorModel = Doctor,
  userModel = User,
  paymentModel = Payment,
  prescriptionModel = Prescription,
  auditEventModel = AuditEvent,
  auditService = createAuditService(),
  paymentAndNotificationService = null,
  startSession = () => mongoose.startSession(),
  nowFn = () => new Date(),
} = {}) {
  async function completeConsultation({
    doctorId,
    appointmentId,
    notes = '',
    diagnosisFreeText = '',
    medicines = [],
    overrideEarlyCompletion = false,
    requestId,
  }) {
    const trimmedNotes = String(notes ?? '').trim();
    const trimmedDiagnosis = String(diagnosisFreeText ?? '').trim();
    const hasPrescription =
      trimmedDiagnosis.length > 0 || trimmedNotes.length > 0 || medicines.length > 0;

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();
      const appointment = await attachSession(
        appointmentModel.findOne({ _id: appointmentId, deletedAt: null }),
        session,
      );
      if (!appointment) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
      }

      if (String(appointment.doctorId) !== String(doctorId)) {
        throw AppError.forbidden(
          'FORBIDDEN',
          'You do not have permission to complete this consultation.',
        );
      }

      if (
        !canTransitionAppointment({
          from: appointment.status,
          to: 'COMPLETED',
          actorRole: 'DOCTOR',
        })
      ) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be marked completed in its current state.',
        );
      }

      const isEarly = now.getTime() < new Date(appointment.startAt).getTime();
      if (isEarly && !overrideEarlyCompletion) {
        throw new AppError({
          statusCode: 422,
          code: 'CONSULTATION_NOT_STARTED',
          publicMessage: 'Cannot complete a consultation before its scheduled start time.',
        });
      }

      const updated = await appointmentModel.findOneAndUpdate(
        {
          _id: appointment._id,
          status: 'CONFIRMED',
          statusVersion: appointment.statusVersion,
        },
        {
          $set: { status: 'COMPLETED' },
          $inc: { statusVersion: 1 },
          $unset: { activeReservationKey: 1 },
        },
        { returnDocument: 'after', session },
      );

      if (!updated) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be marked completed in its current state.',
        );
      }

      let createdRx = null;
      if (hasPrescription) {
        const createdList = await prescriptionModel.create(
          [
            {
              appointmentId: appointment._id,
              patientId: appointment.patientId,
              doctorId: appointment.doctorId,
              diagnosisFreeText: trimmedDiagnosis,
              notes: trimmedNotes,
              medicines,
              issuedAt: now,
              revision: 1,
            },
          ],
          { session },
        );
        createdRx = Array.isArray(createdList) ? createdList[0] : createdList;
      }

      await auditService.recordAuditEvent(
        {
          actorId: doctorId,
          actorRole: 'DOCTOR',
          entityType: 'appointment',
          entityId: appointment._id,
          action: 'APPOINTMENT_COMPLETED',
          safeBefore: { status: 'CONFIRMED' },
          safeAfter: {
            status: 'COMPLETED',
            hasPrescription: Boolean(createdRx),
            revision: createdRx ? 1 : null,
            earlyOverride: Boolean(isEarly && overrideEarlyCompletion),
          },
          requestId,
        },
        { session },
      );

      if (paymentAndNotificationService?.createNotification) {
        await paymentAndNotificationService.createNotification({
          recipientId: appointment.patientId,
          recipientRole: 'PATIENT',
          type: 'APPOINTMENT_COMPLETED',
          appointmentId: appointment._id,
          title: 'Consultation completed',
          body: createdRx
            ? 'Your consultation is complete and a summary is available in your account.'
            : 'Your consultation has been marked completed.',
          dedupeKey: `appt_completed:${appointment._id}`,
          session,
        });
      }

      return {
        appointment: safeAppointmentOutcome(updated),
        prescription: createdRx ? toSafePrescription(createdRx) : null,
      };
    });
  }

  async function issuePrescription({
    doctorId,
    appointmentId,
    notes = '',
    diagnosisFreeText = '',
    medicines = [],
    requestId,
  }) {
    const trimmedNotes = String(notes ?? '').trim();
    const trimmedDiagnosis = String(diagnosisFreeText ?? '').trim();

    if (!trimmedDiagnosis && !trimmedNotes && medicines.length === 0) {
      throw AppError.validationFailed(
        { prescription: ['Provide notes, diagnosis text, or at least one medicine.'] },
        'Prescription content cannot be empty.',
      );
    }

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();
      const appointment = await attachSession(
        appointmentModel.findOne({ _id: appointmentId, deletedAt: null }),
        session,
      );
      if (!appointment) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
      }

      if (String(appointment.doctorId) !== String(doctorId)) {
        throw AppError.forbidden(
          'FORBIDDEN',
          'You do not have permission to issue a prescription for this appointment.',
        );
      }

      if (appointment.status !== 'COMPLETED') {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'Prescriptions can only be issued for completed appointments.',
        );
      }

      const latest = await attachSession(
        prescriptionModel.findOne({ appointmentId: appointment._id }).sort({ revision: -1 }),
        session,
      );
      const nextRevision = (latest?.revision ?? 0) + 1;

      const createdList = await prescriptionModel.create(
        [
          {
            appointmentId: appointment._id,
            patientId: appointment.patientId,
            doctorId: appointment.doctorId,
            diagnosisFreeText: trimmedDiagnosis,
            notes: trimmedNotes,
            medicines,
            issuedAt: now,
            revision: nextRevision,
          },
        ],
        { session },
      );
      const created = Array.isArray(createdList) ? createdList[0] : createdList;

      await auditService.recordAuditEvent(
        {
          actorId: doctorId,
          actorRole: 'DOCTOR',
          entityType: 'prescription',
          entityId: created._id,
          action: 'PRESCRIPTION_ISSUED',
          safeBefore: null,
          safeAfter: {
            revision: nextRevision,
            medicineCount: medicines.length,
          },
          requestId,
        },
        { session },
      );

      if (paymentAndNotificationService?.createNotification) {
        await paymentAndNotificationService.createNotification({
          recipientId: appointment.patientId,
          recipientRole: 'PATIENT',
          type: 'PRESCRIPTION_ISSUED',
          appointmentId: appointment._id,
          title: 'Visit summary updated',
          body: 'A new visit summary revision is available in your appointments.',
          dedupeKey: `prescription_issued:${appointment._id}:r${nextRevision}`,
          session,
        });
      }

      return {
        prescription: toSafePrescription(created),
      };
    });
  }

  async function markNoShow({
    doctorId,
    appointmentId,
    reason,
    gracePeriodMinutes = 15,
    requestId,
  }) {
    const trimmedReason = String(reason ?? '').trim();
    if (!trimmedReason) {
      throw AppError.validationFailed(
        { reason: ['Reason is required to mark a no-show.'] },
        'Reason is required to mark a no-show.',
      );
    }

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();
      const appointment = await attachSession(
        appointmentModel.findOne({ _id: appointmentId, deletedAt: null }),
        session,
      );
      if (!appointment) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
      }

      if (String(appointment.doctorId) !== String(doctorId)) {
        throw AppError.forbidden(
          'FORBIDDEN',
          'You do not have permission to update this appointment.',
        );
      }

      if (
        !canTransitionAppointment({
          from: appointment.status,
          to: 'NO_SHOW',
          actorRole: 'DOCTOR',
        })
      ) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be marked no-show in its current state.',
        );
      }

      const earliestNoShowMs =
        new Date(appointment.startAt).getTime() + gracePeriodMinutes * MS_PER_MINUTE;
      if (now.getTime() < earliestNoShowMs) {
        throw new AppError({
          statusCode: 422,
          code: 'NO_SHOW_GRACE_PERIOD_ACTIVE',
          publicMessage: 'No-show can only be marked after the scheduled grace period.',
        });
      }

      const updated = await appointmentModel.findOneAndUpdate(
        {
          _id: appointment._id,
          status: 'CONFIRMED',
          statusVersion: appointment.statusVersion,
        },
        {
          $set: {
            status: 'NO_SHOW',
            noShowReason: trimmedReason,
          },
          $inc: { statusVersion: 1 },
          $unset: { activeReservationKey: 1 },
        },
        { returnDocument: 'after', session },
      );

      if (!updated) {
        throw AppError.conflict(
          'INVALID_STATE_TRANSITION',
          'This appointment cannot be marked no-show in its current state.',
        );
      }

      await auditService.recordAuditEvent(
        {
          actorId: doctorId,
          actorRole: 'DOCTOR',
          entityType: 'appointment',
          entityId: appointment._id,
          action: 'APPOINTMENT_NO_SHOW',
          safeBefore: { status: 'CONFIRMED' },
          safeAfter: { status: 'NO_SHOW' },
          requestId,
        },
        { session },
      );

      if (paymentAndNotificationService?.createNotification) {
        await paymentAndNotificationService.createNotification({
          recipientId: appointment.patientId,
          recipientRole: 'PATIENT',
          type: 'APPOINTMENT_NO_SHOW',
          appointmentId: appointment._id,
          title: 'Appointment marked no-show',
          body: 'Your appointment was recorded as a no-show after the grace period.',
          dedupeKey: `appt_no_show:${appointment._id}`,
          session,
        });
      }

      return {
        appointment: safeAppointmentOutcome(updated),
      };
    });
  }

  async function getPrescriptionForActor({ actorId, actorRole, appointmentId }) {
    const appointment = await appointmentModel.findOne({ _id: appointmentId, deletedAt: null });
    if (!appointment) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
    }

    if (actorRole === 'PATIENT' && String(appointment.patientId) !== String(actorId)) {
      throw AppError.forbidden(
        'FORBIDDEN',
        'You do not have permission to view this prescription.',
      );
    }
    if (actorRole === 'DOCTOR' && String(appointment.doctorId) !== String(actorId)) {
      throw AppError.forbidden(
        'FORBIDDEN',
        'You do not have permission to view this prescription.',
      );
    }

    const prescription = await prescriptionModel
      .findOne({ appointmentId: appointment._id })
      .sort({ revision: -1 })
      .lean();

    if (!prescription) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'No prescription issued for this appointment.');
    }

    return toSafePrescription(prescription);
  }

  async function getAdminAnalytics({ from, to }) {
    const { fromDate, toDate } = validateAnalyticsRange(from, to);
    const now = nowFn();

    const [statusGroups, revenueGroups, paymentGroups, upcomingLoad, recentEventDocs] =
      await Promise.all([
        appointmentModel.aggregate([
          { $match: { deletedAt: null, startAt: { $gte: fromDate, $lt: toDate } } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        appointmentModel.aggregate([
          { $match: { deletedAt: null, startAt: { $gte: fromDate, $lt: toDate } } },
          { $group: { _id: '$paymentStatus', totalMinor: { $sum: '$feeMinor' }, count: { $sum: 1 } } },
        ]),
        paymentModel.aggregate([
          {
            $match: {
              createdAt: { $gte: fromDate, $lt: toDate },
              status: { $in: ['CAPTURED', 'REFUND_PENDING', 'REFUNDED'] },
            },
          },
          { $group: { _id: '$status', totalMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } },
        ]),
        appointmentModel.countDocuments({
          deletedAt: null,
          status: { $in: ['HELD', 'CONFIRMED'] },
          startAt: { $gte: now },
        }),
        auditEventModel.find({}).sort({ createdAt: -1 }).limit(10).lean(),
      ]);

    return {
      range: { from: fromDate, to: toDate },
      generatedAt: now,
      currency: 'INR',
      appointments: summarizeAppointmentStatusGroups(statusGroups),
      appointmentRevenue: summarizeAppointmentRevenueGroups(revenueGroups),
      providerPayments: summarizeProviderPaymentGroups(paymentGroups),
      upcomingLoad,
      recentEvents: recentEventDocs.map(toSafeAuditEvent),
    };
  }

  async function getDoctorAnalytics({ doctorId, from, to }) {
    const { fromDate, toDate } = validateAnalyticsRange(from, to);
    const now = nowFn();
    const doctorObjectId = new mongoose.Types.ObjectId(String(doctorId));

    const [statusGroups, revenueGroups, upcomingLoad] = await Promise.all([
      appointmentModel.aggregate([
        {
          $match: {
            doctorId: doctorObjectId,
            deletedAt: null,
            startAt: { $gte: fromDate, $lt: toDate },
          },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      appointmentModel.aggregate([
        {
          $match: {
            doctorId: doctorObjectId,
            deletedAt: null,
            startAt: { $gte: fromDate, $lt: toDate },
          },
        },
        { $group: { _id: '$paymentStatus', totalMinor: { $sum: '$feeMinor' }, count: { $sum: 1 } } },
      ]),
      appointmentModel.countDocuments({
        doctorId: doctorObjectId,
        deletedAt: null,
        status: { $in: ['HELD', 'CONFIRMED'] },
        startAt: { $gte: now },
      }),
    ]);

    return {
      range: { from: fromDate, to: toDate },
      generatedAt: now,
      currency: 'INR',
      appointments: summarizeAppointmentStatusGroups(statusGroups),
      appointmentRevenue: summarizeAppointmentRevenueGroups(revenueGroups),
      upcomingLoad,
    };
  }

  async function listAuditEvents({
    entityType,
    entityId,
    actorRole,
    action,
    from,
    to,
    page = 1,
    limit = 20,
  }) {
    const filter = {};
    if (entityType) filter.entityType = entityType;
    if (entityId) filter.entityId = entityId;
    if (actorRole) filter.actorRole = actorRole;
    if (action) filter.action = action;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lt = new Date(to);
    }

    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      auditEventModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      auditEventModel.countDocuments(filter),
    ]);

    return {
      items: docs.map(toSafeAuditEvent),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  const ADMIN_APPT_SORT_MAP = Object.freeze({
    slot_desc: Object.freeze({ startAt: -1, _id: -1 }),
    slot_asc: Object.freeze({ startAt: 1, _id: 1 }),
    newest: Object.freeze({ createdAt: -1, _id: -1 }),
    oldest: Object.freeze({ createdAt: 1, _id: 1 }),
  });

  async function listAdminAppointments({
    page = 1,
    limit = 20,
    status,
    paymentStatus,
    doctorId,
    patientId,
    from,
    to,
    q,
    sort = 'slot_desc',
  }) {
    const filter = {
      deletedAt: null,
      doctorId: { $type: 'objectId' },
      patientId: { $type: 'objectId' },
      startAt: { $exists: true, $ne: null },
      status: { $exists: true, $ne: null },
    };
    if (status) filter.status = status;
    if (paymentStatus) filter.paymentStatus = paymentStatus;
    if (doctorId) filter.doctorId = new mongoose.Types.ObjectId(String(doctorId));
    if (patientId) filter.patientId = new mongoose.Types.ObjectId(String(patientId));

    if (from || to) {
      filter.startAt = { $exists: true, $ne: null };
      if (from) filter.startAt.$gte = new Date(from);
      if (to) filter.startAt.$lte = new Date(to);
    }

    if (q && typeof q === 'string' && q.trim().length > 0) {
      const trimmed = q.trim();
      const escaped = escapeRegex(trimmed);
      const rx = new RegExp(escaped, 'i');
      const orClauses = [
        { 'snapshots.patientName': rx },
        { 'snapshots.doctorName': rx },
        { 'snapshots.doctorSpeciality': rx },
      ];
      if (/^[0-9a-fA-F]{24}$/.test(trimmed)) {
        orClauses.push({ _id: new mongoose.Types.ObjectId(trimmed) });
      }
      filter.$or = orClauses;
    }

    const skip = (page - 1) * limit;
    const sortSpec = ADMIN_APPT_SORT_MAP[sort] ?? ADMIN_APPT_SORT_MAP.slot_desc;

    const [docs, total] = await Promise.all([
      appointmentModel.find(filter).sort(sortSpec).skip(skip).limit(limit).lean(),
      appointmentModel.countDocuments(filter),
    ]);

    const doctorIds = [
      ...new Set(
        docs
          .map((d) => (d.doctorId ? String(d.doctorId) : ''))
          .filter((id) => mongoose.Types.ObjectId.isValid(id)),
      ),
    ];
    const patientIds = [
      ...new Set(
        docs
          .map((d) => (d.patientId ? String(d.patientId) : ''))
          .filter((id) => mongoose.Types.ObjectId.isValid(id)),
      ),
    ];
    const heldSlotIds = [
      ...new Set(
        docs
          .filter((d) => d.status === 'HELD' && d.slotId)
          .map((d) => String(d.slotId))
          .filter((id) => mongoose.Types.ObjectId.isValid(id)),
      ),
    ];

    const [doctorDocs, patientDocs, heldSlotDocs] = await Promise.all([
      doctorIds.length > 0
        ? doctorModel
            .find({ _id: { $in: doctorIds } })
            .select('name speciality timezone deletedAt')
            .lean()
        : Promise.resolve([]),
      patientIds.length > 0
        ? userModel.find({ _id: { $in: patientIds } }).select('name').lean()
        : Promise.resolve([]),
      heldSlotIds.length > 0
        ? slotModel.find({ _id: { $in: heldSlotIds } }).select('holdExpiresAt').lean()
        : Promise.resolve([]),
    ]);

    const doctorMap = new Map(doctorDocs.map((d) => [String(d._id), d]));
    const patientMap = new Map(patientDocs.map((p) => [String(p._id), p]));
    const slotExpiryMap = new Map(heldSlotDocs.map((s) => [String(s._id), s.holdExpiresAt ?? null]));

    const items = docs.map((doc) => {
      const doctorDoc = doctorMap.get(String(doc.doctorId));
      const patientDoc = patientMap.get(String(doc.patientId));
      const holdExpiresAt =
        doc.status === 'HELD' && doc.slotId
          ? slotExpiryMap.get(String(doc.slotId)) ?? null
          : null;

      return {
        id: String(doc._id),
        status: doc.status,
        paymentStatus: doc.paymentStatus,
        startAt: doc.startAt,
        endAt: doc.endAt,
        timezone: doc.timezone,
        feeMinor: doc.feeMinor,
        currency: doc.currency,
        statusVersion: doc.statusVersion,
        holdExpiresAt,
        cancellation: doc.cancellation
          ? {
              cancelledByRole: doc.cancellation.cancelledByRole,
              reason: doc.cancellation.reason ?? '',
              cancelledAt: doc.cancellation.cancelledAt ?? null,
            }
          : null,
        noShowReason: doc.noShowReason ?? '',
        doctor: {
          id: String(doc.doctorId),
          name: doctorDoc?.name ?? doc.snapshots?.doctorName ?? 'Unknown Doctor',
          speciality: doctorDoc?.speciality ?? doc.snapshots?.doctorSpeciality ?? '',
          timezone: doctorDoc?.timezone ?? doc.timezone ?? 'Asia/Kolkata',
          doctorRemoved: Boolean(doctorDoc?.deletedAt),
        },
        patient: {
          id: String(doc.patientId),
          name: patientDoc?.name ?? doc.snapshots?.patientName ?? 'Unknown Patient',
        },
        createdAt: doc.createdAt ?? null,
        updatedAt: doc.updatedAt ?? null,
      };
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
    completeConsultation,
    issuePrescription,
    markNoShow,
    getPrescriptionForActor,
    getAdminAnalytics,
    getDoctorAnalytics,
    listAuditEvents,
    listAdminAppointments,
  };
}
