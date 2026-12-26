// Responsibility: Provide shared Zod v4 scalar parsers, error-envelope schemas, and normalization helpers.
// Input/Output: Raw request scalars/Zod errors -> validated typed values or standardized { code, message, requestId, fieldErrors? } payloads.
// Invariant: Only strict scalar values and flattened field messages are produced; no raw client objects pass through.

import { z } from 'zod';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export const objectIdSchema = z
  .string({ error: 'Invalid identifier.' })
  .trim()
  .regex(OBJECT_ID_REGEX, { error: 'Invalid identifier.' });

export const isoUtcStringSchema = z.iso
  .datetime({ error: 'Expected an ISO-8601 UTC timestamp.' })
  .refine((value) => value.endsWith('Z') && !Number.isNaN(Date.parse(value)), {
    error: 'Timestamp must be a valid UTC date ending with Z.',
  });

export const isoUtcDateSchema = isoUtcStringSchema.transform((value) => new Date(value));

export const paginationSchema = z.object({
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

export const apiErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  requestId: z.string().min(1),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});

export function toApiError({ code, message, requestId, fieldErrors }) {
  return apiErrorSchema.parse({
    code,
    message,
    requestId,
    ...(fieldErrors ? { fieldErrors } : {}),
  });
}

export function formatZodFieldErrors(zodError) {
  return z.flattenError(zodError).fieldErrors;
}

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}
