// Responsibility: Declare versioned /api/v1/clinic routes for consultations, prescriptions, analytics, and audit queries.
// Input/Output: ({ clinicController, authenticate, requireRole }) -> Express Router mounted at /api/v1/clinic.
// Invariant: Every route enforces authentication, explicit RBAC, and Zod v4 request validation before reaching controllers.

import express from 'express';
import { z } from 'zod';
import { validateRequest } from '../../middlewares/auth.js';
import { isoUtcDateSchema, objectIdSchema } from '../../validators/common.js';
import { APPOINTMENT_STATUSES, PAYMENT_STATUSES } from '../../constants/appointmentStates.js';

const MS_PER_DAY = 86_400_000;
const MAX_ANALYTICS_DAYS = 366;

const appointmentIdParam = z.object({
  appointmentId: objectIdSchema,
});

const medicineItemSchema = z.object({
  name: z.string({ error: 'Medicine name is required.' }).trim().min(1).max(120),
  dosage: z.string({ error: 'Dosage is required.' }).trim().min(1).max(80),
  frequency: z.string({ error: 'Frequency is required.' }).trim().min(1).max(80),
  duration: z.string({ error: 'Duration is required.' }).trim().min(1).max(80),
  instructions: z.string({ error: 'Instructions must be a string.' }).trim().max(240).optional().default(''),
});

const completeConsultationBody = z.object({
  diagnosisFreeText: z.string({ error: 'Diagnosis text must be a string.' }).trim().max(1000).optional().default(''),
  notes: z.string({ error: 'Notes must be a string.' }).trim().max(2000).optional().default(''),
  medicines: z.array(medicineItemSchema).max(25, { error: 'At most 25 medicines are allowed.' }).optional().default([]),
  overrideEarlyCompletion: z.boolean({ error: 'overrideEarlyCompletion must be boolean.' }).optional().default(false),
});

const issuePrescriptionBody = z.object({
  diagnosisFreeText: z.string({ error: 'Diagnosis text must be a string.' }).trim().max(1000).optional().default(''),
  notes: z.string({ error: 'Notes must be a string.' }).trim().max(2000).optional().default(''),
  medicines: z.array(medicineItemSchema).max(25, { error: 'At most 25 medicines are allowed.' }).optional().default([]),
});

const markNoShowBody = z.object({
  reason: z.string({ error: 'Reason is required.' }).trim().min(1, { error: 'Reason is required.' }).max(300),
});

const analyticsRangeQuery = z
  .object({
    from: isoUtcDateSchema,
    to: isoUtcDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.to.getTime() <= data.from.getTime()) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'End timestamp must be after start timestamp.',
      });
      return;
    }
    if (data.to.getTime() - data.from.getTime() > MAX_ANALYTICS_DAYS * MS_PER_DAY) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Analytics range must be at most ${MAX_ANALYTICS_DAYS} days.`,
      });
    }
  });

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseBoundaryDate(value, isEnd) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (DATE_ONLY_REGEX.test(trimmed)) {
    const iso = isEnd ? `${trimmed}T23:59:59.999Z` : `${trimmed}T00:00:00.000Z`;
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
      return null;
    }
    return parsed;
  }
  if (!trimmed.endsWith('Z')) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const adminAppointmentsQuery = z
  .object({
    page: z.coerce
      .number({ error: 'Page must be a number.' })
      .int({ error: 'Page must be an integer.' })
      .min(1, { error: 'Page must be at least 1.' })
      .default(1),
    limit: z.coerce
      .number({ error: 'Limit must be a number.' })
      .int({ error: 'Limit must be an integer.' })
      .min(1, { error: 'Limit must be at least 1.' })
      .max(50, { error: 'Limit must be at most 50.' })
      .default(20),
    status: z.enum(APPOINTMENT_STATUSES, { error: 'Invalid appointment status.' }).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES, { error: 'Invalid payment status.' }).optional(),
    doctorId: objectIdSchema.optional(),
    patientId: objectIdSchema.optional(),
    from: z.string({ error: 'Invalid start date.' }).trim().optional(),
    to: z.string({ error: 'Invalid end date.' }).trim().optional(),
    q: z
      .string({ error: 'Invalid search query.' })
      .trim()
      .max(100, { error: 'Search query must be at most 100 characters.' })
      .optional(),
    sort: z
      .enum(['slot_desc', 'slot_asc', 'newest', 'oldest'], { error: 'Unsupported sort option.' })
      .default('slot_desc'),
  })
  .superRefine((data, ctx) => {
    let fromDate;
    let toDate;

    if (data.from !== undefined && data.from !== '') {
      const parsed = parseBoundaryDate(data.from, false);
      if (!parsed) {
        ctx.addIssue({
          code: 'custom',
          path: ['from'],
          message: 'Use YYYY-MM-DD or an ISO-8601 UTC timestamp ending in Z.',
        });
      } else {
        fromDate = parsed;
      }
    }

    if (data.to !== undefined && data.to !== '') {
      const parsed = parseBoundaryDate(data.to, true);
      if (!parsed) {
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: 'Use YYYY-MM-DD or an ISO-8601 UTC timestamp ending in Z.',
        });
      } else {
        toDate = parsed;
      }
    }

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'End date must be on or after start date.',
      });
    }
  })
  .transform((data) => ({
    ...data,
    from: data.from ? parseBoundaryDate(data.from, false) : undefined,
    to: data.to ? parseBoundaryDate(data.to, true) : undefined,
    q: data.q ? data.q : undefined,
  }));

const auditEventsQuery = z.object({
  entityType: z.string({ error: 'Invalid entityType.' }).trim().min(1).max(60).optional(),
  entityId: objectIdSchema.optional(),
  actorRole: z.enum(['PATIENT', 'DOCTOR', 'ADMIN', 'SYSTEM'], { error: 'Invalid actorRole.' }).optional(),
  action: z.string({ error: 'Invalid action.' }).trim().min(1).max(80).optional(),
  from: isoUtcDateSchema.optional(),
  to: isoUtcDateSchema.optional(),
  page: z.coerce.number({ error: 'Page must be a number.' }).int().min(1).default(1),
  limit: z.coerce.number({ error: 'Limit must be a number.' }).int().min(1).max(50).default(20),
});

export function createClinicRoutes({ clinicController, authenticate, requireRole }) {
  const router = express.Router();

  router.post(
    '/appointments/:appointmentId/complete',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ params: appointmentIdParam, body: completeConsultationBody }),
    clinicController.completeConsultation,
  );

  router.post(
    '/appointments/:appointmentId/no-show',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ params: appointmentIdParam, body: markNoShowBody }),
    clinicController.markNoShow,
  );

  router.post(
    '/appointments/:appointmentId/prescription',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ params: appointmentIdParam, body: issuePrescriptionBody }),
    clinicController.issuePrescription,
  );

  router.get(
    '/appointments/:appointmentId/prescription',
    authenticate,
    requireRole('PATIENT', 'DOCTOR', 'ADMIN'),
    validateRequest({ params: appointmentIdParam }),
    clinicController.getPrescription,
  );

  router.get(
    '/admin/analytics',
    authenticate,
    requireRole('ADMIN'),
    validateRequest({ query: analyticsRangeQuery }),
    clinicController.getAdminAnalytics,
  );

  router.get(
    '/admin/appointments',
    authenticate,
    requireRole('ADMIN'),
    validateRequest({ query: adminAppointmentsQuery }),
    clinicController.getAdminAppointments,
  );

  router.get(
    '/admin/audit-events',
    authenticate,
    requireRole('ADMIN'),
    validateRequest({ query: auditEventsQuery }),
    clinicController.getAuditEvents,
  );

  router.get(
    '/doctor/analytics',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ query: analyticsRangeQuery }),
    clinicController.getDoctorAnalytics,
  );

  return router;
}
