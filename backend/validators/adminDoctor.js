// Responsibility: Validate Admin doctor management queries, multipart/JSON payloads, and soft-delete requests with Zod v4.
// Input/Output: Untrusted params/query/multipart body -> allow-listed typed objects; rejects privileged/unknown fields on edit.
// Invariant: Bounds password UTF-8 bytes for bcrypt (8..72), enforces integer minor-unit fees, and validates IANA timezones.

import { z } from 'zod';
import { normalizeEmail, objectIdSchema } from './common.js';
import { updateScheduleBody } from './doctor.js';
import { AppError } from '../utils/appError.js';

const BCRYPT_MAX_UTF8_BYTES = 72;
const SPECIALITY_REGEX = /^[a-zA-Z0-9\s\-&()]+$/;

function isValidTimeZone(value) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const addressSchema = z.strictObject({
  line1: z.string({ error: 'Address line 1 must be a string.' }).trim().max(160).optional().default(''),
  line2: z.string({ error: 'Address line 2 must be a string.' }).trim().max(160).optional().default(''),
  city: z.string({ error: 'City must be a string.' }).trim().max(80).optional().default(''),
  state: z.string({ error: 'State must be a string.' }).trim().max(80).optional().default(''),
  postalCode: z.string({ error: 'Postal code must be a string.' }).trim().max(20).optional().default(''),
});

const patchAddressSchema = z.strictObject({
  line1: z.string({ error: 'Address line 1 must be a string.' }).trim().max(160).optional(),
  line2: z.string({ error: 'Address line 2 must be a string.' }).trim().max(160).optional(),
  city: z.string({ error: 'City must be a string.' }).trim().max(80).optional(),
  state: z.string({ error: 'State must be a string.' }).trim().max(80).optional(),
  postalCode: z.string({ error: 'Postal code must be a string.' }).trim().max(20).optional(),
});

const positiveIntMinorSchema = z.preprocess(
  (value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!/^\d+$/.test(trimmed)) return value;
      return Number(trimmed);
    }
    return value;
  },
  z
    .number({ error: 'Consultation fee must be an integer in minor units.' })
    .int({ error: 'Consultation fee must be an integer in minor units.' })
    .min(1, { error: 'Consultation fee must be greater than zero.' })
    .max(100_000_000, { error: 'Consultation fee exceeds allowed maximum.' }),
);

const experienceYearsSchema = z.preprocess(
  (value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!/^\d+$/.test(trimmed)) return value;
      return Number(trimmed);
    }
    return value;
  },
  z
    .number({ error: 'Experience years must be a whole number.' })
    .int({ error: 'Experience years must be a whole number.' })
    .min(0, { error: 'Experience years cannot be negative.' })
    .max(80, { error: 'Experience years must be at most 80.' }),
);

const qualificationsSchema = z.preprocess(
  (value) => {
    if (Array.isArray(value)) {
      return value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
        .join(', ');
    }
    return value;
  },
  z
    .string({ error: 'Qualifications are required.' })
    .trim()
    .min(1, { error: 'Qualifications are required.' })
    .max(200, { error: 'Qualifications must be at most 200 characters.' }),
);

const timezoneSchema = z
  .string({ error: 'Timezone must be a string.' })
  .trim()
  .min(1, { error: 'Timezone must not be empty.' })
  .max(64, { error: 'Timezone must be at most 64 characters.' })
  .refine(isValidTimeZone, { error: 'Invalid IANA timezone.' });

const schedulePayloadSchema = updateScheduleBody.shape.schedule;

export const adminDoctorIdParam = z.object({
  doctorId: objectIdSchema,
});

export const listAdminDoctorsQuery = z.object({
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
  q: z
    .string({ error: 'Invalid search query.' })
    .trim()
    .min(1, { error: 'Search query must not be empty.' })
    .max(60, { error: 'Search query must be at most 60 characters.' })
    .optional(),
  speciality: z
    .string({ error: 'Invalid speciality filter.' })
    .trim()
    .min(1, { error: 'Speciality must not be empty.' })
    .max(60, { error: 'Speciality must be at most 60 characters.' })
    .regex(SPECIALITY_REGEX, { error: 'Speciality contains unsupported characters.' })
    .optional(),
  includeDeleted: z
    .enum(['true', 'false'], { error: 'includeDeleted must be true or false.' })
    .transform((value) => value === 'true')
    .optional()
    .default(false),
});

export const createDoctorBody = z.object({
  name: z
    .string({ error: 'Name is required.' })
    .trim()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(120, { error: 'Name must be at most 120 characters.' }),
  email: z
    .email({ error: 'Enter a valid email address.' })
    .max(254, { error: 'Email must be at most 254 characters.' })
    .transform(normalizeEmail),
  password: z
    .string({ error: 'Initial password is required.' })
    .min(8, { error: 'Password must be at least 8 characters.' })
    .max(72, { error: 'Password must be at most 72 characters.' })
    .refine((value) => Buffer.byteLength(value, 'utf8') <= BCRYPT_MAX_UTF8_BYTES, {
      error: 'Password must be at most 72 UTF-8 bytes.',
    }),
  speciality: z
    .string({ error: 'Speciality is required.' })
    .trim()
    .min(2, { error: 'Speciality is required.' })
    .max(100, { error: 'Speciality must be at most 100 characters.' })
    .regex(SPECIALITY_REGEX, { error: 'Speciality contains unsupported characters.' }),
  qualifications: qualificationsSchema,
  experienceYears: experienceYearsSchema,
  about: z
    .string({ error: 'About text is required.' })
    .trim()
    .min(10, { error: 'About must be at least 10 characters.' })
    .max(2000, { error: 'About must be at most 2000 characters.' }),
  consultationFeeMinor: positiveIntMinorSchema,
  currency: z.enum(['INR'], { error: 'Only INR currency is supported.' }).default('INR'),
  timezone: timezoneSchema.default('Asia/Kolkata'),
  address: addressSchema.default({ line1: '', line2: '', city: '', state: '', postalCode: '' }),
  schedule: schedulePayloadSchema.optional(),
});

export const updateDoctorBody = z.strictObject({
  name: z
    .string({ error: 'Name must be a string.' })
    .trim()
    .min(2, { error: 'Name must be at least 2 characters.' })
    .max(120, { error: 'Name must be at most 120 characters.' })
    .optional(),
  speciality: z
    .string({ error: 'Speciality must be a string.' })
    .trim()
    .min(2, { error: 'Speciality must be at least 2 characters.' })
    .max(100, { error: 'Speciality must be at most 100 characters.' })
    .regex(SPECIALITY_REGEX, { error: 'Speciality contains unsupported characters.' })
    .optional(),
  qualifications: qualificationsSchema.optional(),
  experienceYears: experienceYearsSchema.optional(),
  about: z
    .string({ error: 'About must be a string.' })
    .trim()
    .min(10, { error: 'About must be at least 10 characters.' })
    .max(2000, { error: 'About must be at most 2000 characters.' })
    .optional(),
  consultationFeeMinor: positiveIntMinorSchema.optional(),
  currency: z.enum(['INR'], { error: 'Only INR currency is supported.' }).optional(),
  timezone: timezoneSchema.optional(),
  address: patchAddressSchema.optional(),
});

export const updateDoctorAvailabilityBody = z.strictObject({
  acceptingBookings: z.boolean({ error: 'acceptingBookings must be a boolean.' }),
});

export const deleteDoctorBody = z
  .object({
    reason: z
      .string({ error: 'Reason must be a string.' })
      .trim()
      .max(300, { error: 'Reason must be at most 300 characters.' })
      .optional()
      .default(''),
  })
  .optional()
  .default({ reason: '' });

function tryParseJsonField(raw, fieldName) {
  if (typeof raw !== 'string') {
    return raw;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return raw;
  }
  try {
    return JSON.parse(trimmed);
  } catch (err) {
    throw AppError.validationFailed(
      { [fieldName]: [`Invalid JSON in ${fieldName}.`] },
      'Review the highlighted fields.',
      { cause: err },
    );
  }
}

export function normalizeDoctorMultipartBody(req, _res, next) {
  if (!req.is('multipart/form-data') || !req.body || typeof req.body !== 'object') {
    next();
    return;
  }

  try {
    const normalized = { ...req.body };

    if (Object.hasOwn(normalized, 'address')) {
      const parsedAddr = tryParseJsonField(normalized.address, 'address');
      if (parsedAddr === undefined) {
        delete normalized.address;
      } else {
        normalized.address = parsedAddr;
      }
    }

    if (Object.hasOwn(normalized, 'qualifications')) {
      const parsedQual = tryParseJsonField(normalized.qualifications, 'qualifications');
      if (parsedQual === undefined) {
        delete normalized.qualifications;
      } else {
        normalized.qualifications = parsedQual;
      }
    }

    if (Object.hasOwn(normalized, 'schedule')) {
      const parsedSched = tryParseJsonField(normalized.schedule, 'schedule');
      if (parsedSched === undefined) {
        delete normalized.schedule;
      } else {
        normalized.schedule = parsedSched;
      }
    }

    req.body = normalized;
    next();
  } catch (err) {
    next(err);
  }
}
