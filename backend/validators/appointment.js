// Responsibility: Validate appointment route params, booking/cancel/reschedule bodies, query filters, and Idempotency-Key headers.
// Input/Output: Untrusted HTTP payloads/headers -> allow-listed Zod v4 values or 422 AppError via next().
// Invariant: Client-supplied fees, statuses, currencies, and patientIds are stripped; mutation idempotency keys are strictly bounded.

import { z } from 'zod';
import { APPOINTMENT_STATUSES } from '../constants/appointmentStates.js';
import { AppError } from '../utils/appError.js';
import { isoUtcDateSchema, objectIdSchema } from './common.js';

const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9._:-]+$/;

export const appointmentIdParam = z.object({
  appointmentId: objectIdSchema,
});

export const createBookingBody = z.object({
  doctorId: objectIdSchema,
  startAt: isoUtcDateSchema,
});

export const cancelBody = z.object({
  reason: z
    .string({ error: 'Reason must be a string.' })
    .trim()
    .max(300, { error: 'Reason must be at most 300 characters.' })
    .optional()
    .default(''),
});

export const rescheduleBody = z.object({
  targetStartAt: isoUtcDateSchema,
});

export const listAppointmentsQuery = z.object({
  status: z.enum(APPOINTMENT_STATUSES, { error: 'Unsupported appointment status filter.' }).optional(),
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
    .default(10),
});

export const idempotencyKeySchema = z
  .string({ error: 'Idempotency-Key header is required (8-128 chars).' })
  .trim()
  .min(8, { error: 'Idempotency-Key must be at least 8 characters.' })
  .max(128, { error: 'Idempotency-Key must be at most 128 characters.' })
  .regex(IDEMPOTENCY_KEY_REGEX, {
    error: 'Idempotency-Key contains unsupported characters.',
  });

export function requireIdempotencyKey(req, _res, next) {
  const raw = req.get('Idempotency-Key');
  const result = idempotencyKeySchema.safeParse(raw);
  if (!result.success) {
    const message = 'Idempotency-Key header is required (8-128 chars).';
    next(AppError.validationFailed({ 'Idempotency-Key': [message] }, message));
    return;
  }
  req.idempotencyKey = result.data;
  next();
}

export function optionalIdempotencyKey(req, _res, next) {
  const raw = req.get('Idempotency-Key');
  if (raw === undefined || raw.trim() === '') {
    req.idempotencyKey = null;
    next();
    return;
  }
  const result = idempotencyKeySchema.safeParse(raw);
  if (!result.success) {
    const message = 'Idempotency-Key header must be 8-128 valid characters.';
    next(AppError.validationFailed({ 'Idempotency-Key': [message] }, message));
    return;
  }
  req.idempotencyKey = result.data;
  next();
}
