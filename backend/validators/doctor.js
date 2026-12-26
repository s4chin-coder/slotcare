// Responsibility: Validate doctor discovery queries, slot windows, doctorId params, and schedule updates with Zod v4.
// Input/Output: Untrusted params/query/body scalars -> strictly typed, allow-listed validated objects.
// Invariant: Bounds browse window to MAX_BROWSE_WINDOW_DAYS, validates IANA timezones, and rejects invalid shifts or breaks.

import { z } from 'zod';
import { MAX_BROWSE_WINDOW_DAYS } from '../constants/appointmentStates.js';
import { isoUtcDateSchema, isoUtcStringSchema, objectIdSchema } from './common.js';

const MS_PER_DAY = 86_400_000;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const SPECIALITY_REGEX = /^[a-zA-Z0-9\s\-&()]+$/;

function toMinutes(hhMm) {
  const [h, m] = hhMm.split(':');
  return Number(h) * 60 + Number(m);
}

function isValidTimeZone(value) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const doctorIdParam = z.object({
  doctorId: objectIdSchema,
});

export const listDoctorsQuery = z.object({
  speciality: z
    .string({ error: 'Invalid speciality filter.' })
    .trim()
    .min(1, { error: 'Speciality must not be empty.' })
    .max(60, { error: 'Speciality must be at most 60 characters.' })
    .regex(SPECIALITY_REGEX, { error: 'Speciality contains unsupported characters.' })
    .optional(),
  q: z
    .string({ error: 'Invalid search query.' })
    .trim()
    .min(1, { error: 'Search query must not be empty.' })
    .max(60, { error: 'Search query must be at most 60 characters.' })
    .optional(),
  acceptingBookings: z
    .enum(['true', 'false'], { error: 'acceptingBookings must be true or false.' })
    .transform((value) => value === 'true')
    .optional(),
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
  sort: z
    .enum(['name_asc', 'name_desc', 'fee_asc', 'fee_desc', 'experience_desc'], {
      error: 'Unsupported sort option.',
    })
    .default('name_asc'),
});

export const doctorSlotsQuery = z
  .object({
    from: isoUtcStringSchema,
    to: isoUtcStringSchema,
  })
  .superRefine((data, ctx) => {
    const fromMs = Date.parse(data.from);
    const toMs = Date.parse(data.to);
    if (toMs <= fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'End timestamp must be after start timestamp.',
      });
      return;
    }
    if (toMs - fromMs > MAX_BROWSE_WINDOW_DAYS * MS_PER_DAY) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Browse window must be at most ${MAX_BROWSE_WINDOW_DAYS} days.`,
      });
    }
  });

const breakWindowSchema = z
  .object({
    startTime: z.string({ error: 'Break startTime is required.' }).regex(TIME_HH_MM_REGEX, {
      error: 'Use HH:mm 24-hour format.',
    }),
    endTime: z.string({ error: 'Break endTime is required.' }).regex(TIME_HH_MM_REGEX, {
      error: 'Use HH:mm 24-hour format.',
    }),
  })
  .superRefine((brk, ctx) => {
    if (toMinutes(brk.endTime) <= toMinutes(brk.startTime)) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'Break endTime must be after startTime.',
      });
    }
  });

const weeklyHourSchema = z
  .object({
    dayOfWeek: z
      .number({ error: 'dayOfWeek is required.' })
      .int({ error: 'dayOfWeek must be an integer.' })
      .min(0, { error: 'dayOfWeek must be between 0 and 6.' })
      .max(6, { error: 'dayOfWeek must be between 0 and 6.' }),
    startTime: z.string({ error: 'startTime is required.' }).regex(TIME_HH_MM_REGEX, {
      error: 'Use HH:mm 24-hour format.',
    }),
    endTime: z.string({ error: 'endTime is required.' }).regex(TIME_HH_MM_REGEX, {
      error: 'Use HH:mm 24-hour format.',
    }),
    slotDurationMinutes: z
      .number({ error: 'slotDurationMinutes must be a number.' })
      .int({ error: 'slotDurationMinutes must be an integer.' })
      .min(15, { error: 'slotDurationMinutes must be at least 15.' })
      .max(120, { error: 'slotDurationMinutes must be at most 120.' })
      .default(30),
    breaks: z.array(breakWindowSchema).max(10, { error: 'Too many breaks in shift.' }).default([]),
  })
  .superRefine((entry, ctx) => {
    const startMin = toMinutes(entry.startTime);
    const endMin = toMinutes(entry.endTime);
    if (endMin <= startMin) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'endTime must be after startTime.',
      });
      return;
    }

    entry.breaks.forEach((brk, idx) => {
      const bStart = toMinutes(brk.startTime);
      const bEnd = toMinutes(brk.endTime);
      if (bStart < startMin || bEnd > endMin) {
        ctx.addIssue({
          code: 'custom',
          path: ['breaks', idx],
          message: 'Break must fall completely within shift hours.',
        });
      }
    });
  });

const leaveRangeSchema = z
  .object({
    startAt: isoUtcDateSchema,
    endAt: isoUtcDateSchema,
    reason: z
      .string({ error: 'Reason must be a string.' })
      .trim()
      .max(200, { error: 'Reason must be at most 200 characters.' })
      .optional()
      .default(''),
  })
  .superRefine((leave, ctx) => {
    if (leave.endAt.getTime() <= leave.startAt.getTime()) {
      ctx.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: 'Leave endAt must be after startAt.',
      });
    }
  });

export const updateScheduleBody = z.object({
  timezone: z
    .string({ error: 'Timezone must be a string.' })
    .trim()
    .min(1, { error: 'Timezone must not be empty.' })
    .max(64, { error: 'Timezone must be at most 64 characters.' })
    .refine(isValidTimeZone, { error: 'Invalid IANA timezone.' })
    .optional(),
  schedule: z.object({
    weeklyHours: z
      .array(weeklyHourSchema)
      .max(28, { error: 'At most 28 weeklyHour entries allowed.' })
      .default([]),
    leaveRanges: z
      .array(leaveRangeSchema)
      .max(50, { error: 'At most 50 leaveRange entries allowed.' })
      .default([]),
  }),
});
