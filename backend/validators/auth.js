// Responsibility: Validate authentication request bodies for patient registration and account logins.
// Input/Output: Untrusted request body objects -> allow-listed, normalized Zod v4 parsed credentials.
// Invariant: Privileged fields (role, active, tokenVersion, deletedAt) are omitted/stripped, and passwords respect bcrypt's 72-byte UTF-8 cap.

import { z } from 'zod';
import { normalizeEmail } from './common.js';

const BCRYPT_MAX_UTF8_BYTES = 72;

const emailSchema = z
  .string({ error: 'Email is required.' })
  .trim()
  .pipe(z.email({ error: 'Enter a valid email address.' }))
  .transform(normalizeEmail);

export const registerPatientBody = z.object({
  name: z
    .string({ error: 'Name is required.' })
    .trim()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(100, { error: 'Name must be at most 100 characters.' }),
  email: emailSchema,
  password: z
    .string({ error: 'Password is required.' })
    .min(8, { error: 'Password must be at least 8 characters.' })
    .max(BCRYPT_MAX_UTF8_BYTES, { error: 'Password must be at most 72 characters.' })
    .refine((val) => Buffer.byteLength(val, 'utf8') <= BCRYPT_MAX_UTF8_BYTES, {
      error: 'Password must be at most 72 UTF-8 bytes.',
    }),
  phone: z
    .string({ error: 'Phone must be a string.' })
    .trim()
    .max(20, { error: 'Phone must be at most 20 characters.' })
    .optional()
    .default(''),
});

export const loginBody = z.object({
  email: emailSchema,
  password: z
    .string({ error: 'Password is required.' })
    .min(1, { error: 'Password is required.' })
    .max(BCRYPT_MAX_UTF8_BYTES, { error: 'Password must be at most 72 characters.' }),
});

export const demoLoginBody = z.strictObject({
  role: z.enum(['PATIENT', 'DOCTOR', 'ADMIN'], { error: 'Role must be PATIENT, DOCTOR, or ADMIN.' }),
});

const addressUpdateSchema = z.object({
  line1: z.string({ error: 'Invalid address line 1.' }).trim().max(160).optional(),
  line2: z.string({ error: 'Invalid address line 2.' }).trim().max(160).optional(),
  city: z.string({ error: 'Invalid city.' }).trim().max(80).optional(),
  state: z.string({ error: 'Invalid state.' }).trim().max(80).optional(),
  postalCode: z.string({ error: 'Invalid postal code.' }).trim().max(20).optional(),
});

export const updateProfileBody = z.object({
  name: z
    .string({ error: 'Name must be a string.' })
    .trim()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(100, { error: 'Name must be at most 100 characters.' })
    .optional(),
  phone: z
    .string({ error: 'Phone must be a string.' })
    .trim()
    .max(30, { error: 'Phone must be at most 30 characters.' })
    .optional(),
  gender: z
    .enum(['NOT_SPECIFIED', 'MALE', 'FEMALE', 'OTHER'], { error: 'Invalid gender selection.' })
    .optional(),
  dateOfBirth: z
    .union([
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use YYYY-MM-DD format.' }),
      z.literal(''),
      z.null(),
    ])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === '' || val === null) return null;
      const parsed = new Date(`${val}T00:00:00.000Z`);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }),
  address: addressUpdateSchema.optional(),
});
