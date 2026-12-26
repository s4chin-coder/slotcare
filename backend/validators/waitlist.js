// Responsibility: Validate waitlist HTTP params, bodies, and query filters using Zod v4 strict schemas.
// Input/Output: Untrusted HTTP payloads -> allow-listed Zod v4 parsed scalars; rejects unknown fields.
// Invariant: Date keys must be valid YYYY-MM-DD calendar strings; client-supplied patientIds/statuses are rejected.

import { z } from 'zod';
import { WAITLIST_STATUSES } from '../constants/appointmentStates.js';
import { objectIdSchema } from './common.js';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDateKey(value) {
  if (!DATE_KEY_REGEX.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const waitlistEntryIdParam = z.strictObject({
  entryId: objectIdSchema,
});

export const joinWaitlistBody = z.strictObject({
  doctorId: objectIdSchema,
  date: z
    .string({ error: 'Date is required.' })
    .trim()
    .refine(isValidCalendarDateKey, { error: 'Date must be a valid YYYY-MM-DD calendar date.' }),
});

export const listWaitlistQuery = z.strictObject({
  status: z.enum(WAITLIST_STATUSES, { error: 'Unsupported waitlist status filter.' }).optional(),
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
});
