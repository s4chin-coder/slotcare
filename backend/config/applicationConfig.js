// Responsibility: Validate and normalize backend runtime configuration at startup without exposing secret values.
// Input/Output: env record (defaults to process.env) -> immutable validated config object, or throws listing invalid variable names only.
// Invariant: No localhost defaults, no wildcard CORS origins, HTTPS-only CORS origins in production, and no env values appear in error messages.

import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
const NODE_ENVS = ['development', 'test', 'production'];

function isValidTimeZone(value) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseCorsOrigins(rawValue) {
  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    return { ok: false };
  }

  const entries = rawValue
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    return { ok: false };
  }

  const origins = [];
  for (const entry of entries) {
    if (entry.includes('*')) {
      return { ok: false };
    }
    let parsed;
    try {
      parsed = new URL(entry);
    } catch {
      return { ok: false };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false };
    }
    if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
      return { ok: false };
    }
    if (!origins.includes(parsed.origin)) {
      origins.push(parsed.origin);
    }
  }

  return { ok: true, origins };
}

function parseTrustProxy(rawValue, nodeEnv) {
  if (rawValue === undefined || rawValue === '') {
    return { ok: true, value: nodeEnv === 'production' ? 1 : false };
  }

  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true') {
    return { ok: true, value: true };
  }
  if (normalized === 'false') {
    return { ok: true, value: false };
  }
  if (/^\d+$/.test(normalized)) {
    const hopCount = Number(normalized);
    if (Number.isSafeInteger(hopCount) && hopCount >= 0) {
      return { ok: true, value: hopCount };
    }
  }

  return { ok: false };
}

function parseBooleanFlag(rawValue, fallback = false) {
  if (rawValue === undefined || rawValue === '') {
    return { ok: true, value: fallback };
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true') return { ok: true, value: true };
  if (normalized === 'false') return { ok: true, value: false };
  return { ok: false };
}

function parseFrontendBaseUrl(rawValue) {
  if (rawValue === undefined || String(rawValue).trim() === '') {
    return { ok: true, value: null };
  }
  const trimmed = String(rawValue).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false };
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return { ok: false };
  }
  return { ok: true, value: trimmed };
}

const rawEnvSchema = z
  .object({
    NODE_ENV: z.enum(NODE_ENVS, { error: 'Invalid NODE_ENV' }),
    PORT: z.coerce
      .number({ error: 'Invalid PORT' })
      .int({ error: 'Invalid PORT' })
      .min(1, { error: 'Invalid PORT' })
      .max(65535, { error: 'Invalid PORT' }),
    MONGODB_URI: z
      .string({ error: 'Invalid MONGODB_URI' })
      .trim()
      .min(1, { error: 'Invalid MONGODB_URI' })
      .refine(
        (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
        { error: 'Invalid MONGODB_URI' },
      ),
    JWT_SECRET: z
      .string({ error: 'Invalid JWT_SECRET' })
      .min(1, { error: 'Invalid JWT_SECRET' }),
    JWT_ISSUER: z.string({ error: 'Invalid JWT_ISSUER' }).trim().min(1, { error: 'Invalid JWT_ISSUER' }),
    JWT_AUDIENCE: z
      .string({ error: 'Invalid JWT_AUDIENCE' })
      .trim()
      .min(1, { error: 'Invalid JWT_AUDIENCE' }),
    CORS_ALLOWED_ORIGINS: z
      .string({ error: 'Invalid CORS_ALLOWED_ORIGINS' })
      .trim()
      .min(1, { error: 'Invalid CORS_ALLOWED_ORIGINS' }),
    CLOUDINARY_NAME: z
      .string({ error: 'Invalid CLOUDINARY_NAME' })
      .trim()
      .min(1, { error: 'Invalid CLOUDINARY_NAME' }),
    CLOUDINARY_API_KEY: z
      .string({ error: 'Invalid CLOUDINARY_API_KEY' })
      .trim()
      .min(1, { error: 'Invalid CLOUDINARY_API_KEY' }),
    CLOUDINARY_SECRET_KEY: z
      .string({ error: 'Invalid CLOUDINARY_SECRET_KEY' })
      .trim()
      .min(1, { error: 'Invalid CLOUDINARY_SECRET_KEY' }),
    RAZORPAY_KEY_ID: z
      .string({ error: 'Invalid RAZORPAY_KEY_ID' })
      .trim()
      .min(1, { error: 'Invalid RAZORPAY_KEY_ID' }),
    RAZORPAY_KEY_SECRET: z
      .string({ error: 'Invalid RAZORPAY_KEY_SECRET' })
      .trim()
      .min(1, { error: 'Invalid RAZORPAY_KEY_SECRET' }),
    RAZORPAY_WEBHOOK_SECRET: z
      .string({ error: 'Invalid RAZORPAY_WEBHOOK_SECRET' })
      .trim()
      .min(1, { error: 'Invalid RAZORPAY_WEBHOOK_SECRET' }),
    APP_TIMEZONE: z
      .string({ error: 'Invalid APP_TIMEZONE' })
      .trim()
      .min(1, { error: 'Invalid APP_TIMEZONE' })
      .default('Asia/Kolkata')
      .refine(isValidTimeZone, { error: 'Invalid APP_TIMEZONE' }),
    HOLD_MINUTES: z.coerce
      .number({ error: 'Invalid HOLD_MINUTES' })
      .int({ error: 'Invalid HOLD_MINUTES' })
      .min(1, { error: 'Invalid HOLD_MINUTES' })
      .max(60, { error: 'Invalid HOLD_MINUTES' })
      .default(10),
    CANCELLATION_WINDOW_MINUTES: z.coerce
      .number({ error: 'Invalid CANCELLATION_WINDOW_MINUTES' })
      .int({ error: 'Invalid CANCELLATION_WINDOW_MINUTES' })
      .min(0, { error: 'Invalid CANCELLATION_WINDOW_MINUTES' })
      .max(10080, { error: 'Invalid CANCELLATION_WINDOW_MINUTES' })
      .default(120),
    WAITLIST_OFFER_TTL_MINUTES: z.coerce
      .number({ error: 'Invalid WAITLIST_OFFER_TTL_MINUTES' })
      .int({ error: 'Invalid WAITLIST_OFFER_TTL_MINUTES' })
      .min(5, { error: 'Invalid WAITLIST_OFFER_TTL_MINUTES' })
      .max(1440, { error: 'Invalid WAITLIST_OFFER_TTL_MINUTES' })
      .default(30),
    SMTP_HOST: z.string({ error: 'Invalid SMTP_HOST' }).trim().optional().default(''),
    SMTP_PORT: z.coerce
      .number({ error: 'Invalid SMTP_PORT' })
      .int({ error: 'Invalid SMTP_PORT' })
      .min(1, { error: 'Invalid SMTP_PORT' })
      .max(65535, { error: 'Invalid SMTP_PORT' })
      .default(587),
    SMTP_SECURE: z.string({ error: 'Invalid SMTP_SECURE' }).optional(),
    SMTP_USER: z.string({ error: 'Invalid SMTP_USER' }).optional().default(''),
    SMTP_PASS: z.string({ error: 'Invalid SMTP_PASS' }).optional().default(''),
    EMAIL_FROM: z.string({ error: 'Invalid EMAIL_FROM' }).trim().optional().default(''),
    FRONTEND_BASE_URL: z.string({ error: 'Invalid FRONTEND_BASE_URL' }).optional(),
    WAITLIST_EMAIL_MAX_ATTEMPTS: z.coerce
      .number({ error: 'Invalid WAITLIST_EMAIL_MAX_ATTEMPTS' })
      .int({ error: 'Invalid WAITLIST_EMAIL_MAX_ATTEMPTS' })
      .min(1, { error: 'Invalid WAITLIST_EMAIL_MAX_ATTEMPTS' })
      .max(20, { error: 'Invalid WAITLIST_EMAIL_MAX_ATTEMPTS' })
      .default(5),
    WAITLIST_EMAIL_RETRY_BASE_SECONDS: z.coerce
      .number({ error: 'Invalid WAITLIST_EMAIL_RETRY_BASE_SECONDS' })
      .int({ error: 'Invalid WAITLIST_EMAIL_RETRY_BASE_SECONDS' })
      .min(1, { error: 'Invalid WAITLIST_EMAIL_RETRY_BASE_SECONDS' })
      .max(3600, { error: 'Invalid WAITLIST_EMAIL_RETRY_BASE_SECONDS' })
      .default(60),
    WAITLIST_SWEEP_INTERVAL_SECONDS: z.coerce
      .number({ error: 'Invalid WAITLIST_SWEEP_INTERVAL_SECONDS' })
      .int({ error: 'Invalid WAITLIST_SWEEP_INTERVAL_SECONDS' })
      .min(5, { error: 'Invalid WAITLIST_SWEEP_INTERVAL_SECONDS' })
      .max(3600, { error: 'Invalid WAITLIST_SWEEP_INTERVAL_SECONDS' })
      .default(60),
    LOG_LEVEL: z.enum(LOG_LEVELS, { error: 'Invalid LOG_LEVEL' }).default('info'),
    TRUST_PROXY: z.string({ error: 'Invalid TRUST_PROXY' }).optional(),
    DEMO_LOGIN_ENABLED: z.string({ error: 'Invalid DEMO_LOGIN_ENABLED' }).optional(),
    DEMO_ADMIN_EMAIL: z.string({ error: 'Invalid DEMO_ADMIN_EMAIL' }).trim().optional().default(''),
    DEMO_DOCTOR_EMAIL: z.string({ error: 'Invalid DEMO_DOCTOR_EMAIL' }).trim().optional().default(''),
    DEMO_PATIENT_EMAIL: z.string({ error: 'Invalid DEMO_PATIENT_EMAIL' }).trim().optional().default(''),
    DEMO_PROTECT_SHARED_DOCTORS: z
      .string({ error: 'Invalid DEMO_PROTECT_SHARED_DOCTORS' })
      .optional(),
  })
  .superRefine((data, ctx) => {
    const minSecretLength = data.NODE_ENV === 'production' ? 32 : 16;
    if (data.JWT_SECRET.length < minSecretLength) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'Invalid JWT_SECRET',
      });
    }

    const parsedCors = parseCorsOrigins(data.CORS_ALLOWED_ORIGINS);
    if (!parsedCors.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'Invalid CORS_ALLOWED_ORIGINS',
      });
    } else if (
      data.NODE_ENV === 'production' &&
      parsedCors.origins.some((origin) => !origin.startsWith('https://'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'Invalid CORS_ALLOWED_ORIGINS',
      });
    }

    const parsedTrustProxy = parseTrustProxy(data.TRUST_PROXY, data.NODE_ENV);
    if (!parsedTrustProxy.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['TRUST_PROXY'],
        message: 'Invalid TRUST_PROXY',
      });
    }

    const parsedSmtpSecure = parseBooleanFlag(data.SMTP_SECURE, false);
    if (!parsedSmtpSecure.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_SECURE'],
        message: 'Invalid SMTP_SECURE',
      });
    }

    const hasUser = typeof data.SMTP_USER === 'string' && data.SMTP_USER.length > 0;
    const hasPass = typeof data.SMTP_PASS === 'string' && data.SMTP_PASS.length > 0;
    if (data.SMTP_HOST && data.EMAIL_FROM && hasUser !== hasPass) {
      ctx.addIssue({
        code: 'custom',
        path: [hasUser ? 'SMTP_PASS' : 'SMTP_USER'],
        message: 'Invalid SMTP credentials pair',
      });
    }

    const parsedFrontendUrl = parseFrontendBaseUrl(data.FRONTEND_BASE_URL);
    if (!parsedFrontendUrl.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['FRONTEND_BASE_URL'],
        message: 'Invalid FRONTEND_BASE_URL',
      });
    }

    const parsedDemoEnabled = parseBooleanFlag(data.DEMO_LOGIN_ENABLED, false);
    if (!parsedDemoEnabled.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEMO_LOGIN_ENABLED'],
        message: 'Invalid DEMO_LOGIN_ENABLED',
      });
    }

    const parsedDemoProtect = parseBooleanFlag(data.DEMO_PROTECT_SHARED_DOCTORS, false);
    if (!parsedDemoProtect.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEMO_PROTECT_SHARED_DOCTORS'],
        message: 'Invalid DEMO_PROTECT_SHARED_DOCTORS',
      });
    }

    const emailCheck = z.email();
    for (const field of ['DEMO_ADMIN_EMAIL', 'DEMO_DOCTOR_EMAIL', 'DEMO_PATIENT_EMAIL']) {
      if (data[field] && !emailCheck.safeParse(data[field]).success) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `Invalid ${field}`,
        });
      }
    }
  });

export function loadConfig(env = process.env) {
  const result = rawEnvSchema.safeParse(env);

  if (!result.success) {
    const flattened = z.flattenError(result.error);
    const invalidNames = Object.keys(flattened.fieldErrors).sort();
    throw new Error(
      `Invalid or missing environment variables: ${invalidNames.join(', ') || 'CONFIGURATION'}`,
    );
  }

  const data = result.data;
  const corsOrigins = parseCorsOrigins(data.CORS_ALLOWED_ORIGINS).origins;
  const trustProxy = parseTrustProxy(data.TRUST_PROXY, data.NODE_ENV).value;
  const smtpSecure = parseBooleanFlag(data.SMTP_SECURE, false).value;
  const frontendBaseUrl = parseFrontendBaseUrl(data.FRONTEND_BASE_URL).value;
  const smtpEnabled = Boolean(data.SMTP_HOST && data.EMAIL_FROM);
  const demoLoginEnabled = parseBooleanFlag(data.DEMO_LOGIN_ENABLED, false).value;
  const demoProtectSharedDoctors = parseBooleanFlag(data.DEMO_PROTECT_SHARED_DOCTORS, false).value;
  const demoAdminEmail = data.DEMO_ADMIN_EMAIL.toLowerCase();
  const demoDoctorEmail = data.DEMO_DOCTOR_EMAIL.toLowerCase();
  const demoPatientEmail = data.DEMO_PATIENT_EMAIL.toLowerCase();

  return Object.freeze({
    ...data,
    CORS_ALLOWED_ORIGINS: Object.freeze(corsOrigins),
    TRUST_PROXY: trustProxy,
    SMTP_SECURE: smtpSecure,
    FRONTEND_BASE_URL: frontendBaseUrl,
    emailEnabled: smtpEnabled,
    DEMO_LOGIN_ENABLED: demoLoginEnabled,
    DEMO_PROTECT_SHARED_DOCTORS: demoProtectSharedDoctors,
    DEMO_ADMIN_EMAIL: demoAdminEmail,
    DEMO_DOCTOR_EMAIL: demoDoctorEmail,
    DEMO_PATIENT_EMAIL: demoPatientEmail,
    demoLoginEnabled,
    demoProtectSharedDoctors,
    demoAdminEmail,
    demoDoctorEmail,
    demoPatientEmail,
    smtp: Object.freeze({
      host: data.SMTP_HOST,
      port: data.SMTP_PORT,
      secure: smtpSecure,
      user: data.SMTP_USER,
      pass: data.SMTP_PASS,
      from: data.EMAIL_FROM,
    }),
  });
}
