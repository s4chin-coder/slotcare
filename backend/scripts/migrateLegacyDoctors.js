// Responsibility: Safely and idempotently backfill v1 doctor schema fields on legacy documents and materialize future UTC slots.
// Input/Output: CLI flags (--dry-run | --apply, optional --fee-multiplier=<n>) -> safe summary counts only; refuses production.
// Invariant: Zero PII/secret output, zero destructive deletes/unsets, never overwrites existing v1 fields, and preserves schema rules.

import { pathToFileURL } from 'node:url';
import Doctor from '../models/doctorModel.js';
import { createAvailabilityService } from '../services/availabilityService.js';

const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$/;
const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const DEFAULT_WEEKLY_HOURS = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  startTime: '09:00',
  endTime: '17:00',
  slotDurationMinutes: 30,
  breaks: [{ startTime: '13:00', endTime: '14:00' }],
}));

function parseArgs(argv) {
  let apply = false;
  let explicitMultiplier = null;

  for (const arg of argv) {
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg.startsWith('--fee-multiplier=')) {
      const raw = arg.slice('--fee-multiplier='.length);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100000) {
        throw new Error('Invalid --fee-multiplier value (expected positive integer <= 100000).');
      }
      explicitMultiplier = parsed;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { apply, explicitMultiplier };
}

function parseExperienceYears(rawValue) {
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return Math.max(0, Math.min(80, Math.trunc(rawValue)));
  }
  if (typeof rawValue === 'string') {
    const match = rawValue.match(/\d+/);
    if (match) {
      return Math.max(0, Math.min(80, Number.parseInt(match[0], 10)));
    }
  }
  return 0;
}

function normalizeAddress(rawAddress) {
  const src = rawAddress && typeof rawAddress === 'object' ? rawAddress : {};
  const bound = (val, max) => (typeof val === 'string' ? val.trim().slice(0, max) : '');
  return {
    line1: bound(src.line1, 160),
    line2: bound(src.line2, 160),
    city: bound(src.city, 80),
    state: bound(src.state, 80),
    postalCode: bound(src.postalCode, 20),
  };
}

function resolveFeeMultiplier(docs, explicitMultiplier) {
  if (explicitMultiplier !== null) {
    return explicitMultiplier;
  }
  const missingFeeDocs = docs.filter(
    (doc) => typeof doc.consultationFeeMinor !== 'number' || !Number.isInteger(doc.consultationFeeMinor),
  );
  const numericFees = missingFeeDocs
    .map((doc) => Number(doc.fees))
    .filter((val) => Number.isFinite(val) && val > 0);
  const maxFee = numericFees.length > 0 ? Math.max(...numericFees) : 0;
  return maxFee >= 200 ? 100 : 1000;
}

function buildMissingV1Patch(doc, feeMultiplier) {
  const patch = {};
  let missingBcrypt = false;

  if (typeof doc.active !== 'boolean') {
    patch.active = true;
  }
  if (!Object.prototype.hasOwnProperty.call(doc, 'deletedAt')) {
    patch.deletedAt = null;
  }
  if (typeof doc.acceptingBookings !== 'boolean') {
    patch.acceptingBookings = typeof doc.available === 'boolean' ? doc.available : true;
  }
  if (doc.role !== 'DOCTOR') {
    patch.role = 'DOCTOR';
  }
  if (typeof doc.tokenVersion !== 'number' || !Number.isInteger(doc.tokenVersion) || doc.tokenVersion < 1) {
    patch.tokenVersion = 1;
  }
  if (typeof doc.passwordHash !== 'string' || doc.passwordHash.length === 0) {
    if (typeof doc.password === 'string' && BCRYPT_HASH_REGEX.test(doc.password)) {
      patch.passwordHash = doc.password;
    } else {
      missingBcrypt = true;
    }
  }
  if (typeof doc.profileImage !== 'string' || doc.profileImage.length === 0) {
    const legacyImage = typeof doc.image === 'string' ? doc.image.trim() : '';
    patch.profileImage = legacyImage.slice(0, 2048);
  }
  if (typeof doc.qualifications !== 'string' || doc.qualifications.length === 0) {
    const legacyDegree = typeof doc.degree === 'string' ? doc.degree.trim() : '';
    patch.qualifications = legacyDegree.slice(0, 200);
  }
  if (
    typeof doc.experienceYears !== 'number' ||
    !Number.isInteger(doc.experienceYears) ||
    doc.experienceYears < 0 ||
    doc.experienceYears > 80
  ) {
    patch.experienceYears = parseExperienceYears(doc.experience);
  }

  const normalizedAddr = normalizeAddress(doc.address);
  const existingAddr = doc.address && typeof doc.address === 'object' ? doc.address : {};
  const missingAddrKey = ['line1', 'line2', 'city', 'state', 'postalCode'].some(
    (key) => typeof existingAddr[key] !== 'string',
  );
  if (missingAddrKey) {
    patch.address = normalizedAddr;
  }

  if (doc.currency !== 'INR') {
    patch.currency = 'INR';
  }
  if (
    typeof doc.consultationFeeMinor !== 'number' ||
    !Number.isInteger(doc.consultationFeeMinor) ||
    doc.consultationFeeMinor < 0
  ) {
    const legacyFee = Number(doc.fees);
    const baseFee = Number.isFinite(legacyFee) && legacyFee >= 0 ? legacyFee : 50;
    patch.consultationFeeMinor = Math.max(0, Math.round(baseFee * feeMultiplier));
  }
  if (typeof doc.timezone !== 'string' || doc.timezone.trim().length === 0) {
    patch.timezone = DEFAULT_TIMEZONE;
  }
  if (
    typeof doc.scheduleVersion !== 'number' ||
    !Number.isInteger(doc.scheduleVersion) ||
    doc.scheduleVersion < 1
  ) {
    patch.scheduleVersion = 1;
  }
  if (
    !doc.schedule ||
    !Array.isArray(doc.schedule.weeklyHours) ||
    !Array.isArray(doc.schedule.leaveRanges)
  ) {
    patch.schedule = {
      weeklyHours: DEFAULT_WEEKLY_HOURS,
      leaveRanges: [],
    };
  }

  return { patch, missingBcrypt };
}

export async function migrateLegacyDoctors({
  doctorModel = Doctor,
  availabilityService = createAvailabilityService(),
  apply = false,
  explicitMultiplier = null,
  now = new Date(),
} = {}) {
  const docs = await doctorModel.collection.find({}).toArray();
  const feeMultiplierUsed = resolveFeeMultiplier(docs, explicitMultiplier);

  let wouldUpdate = 0;
  let updated = 0;
  let skippedAlreadyV1 = 0;
  let missingBcryptCount = 0;
  let slotsMaterialized = 0;

  for (const doc of docs) {
    const { patch, missingBcrypt } = buildMissingV1Patch(doc, feeMultiplierUsed);
    if (missingBcrypt) {
      missingBcryptCount += 1;
    }

    const patchKeys = Object.keys(patch);
    if (patchKeys.length === 0) {
      skippedAlreadyV1 += 1;
    } else if (!apply) {
      wouldUpdate += 1;
    } else if (missingBcrypt) {
      // Do not write a partial doctor record missing passwordHash; require explicit password reset.
      wouldUpdate += 0;
    } else {
      await doctorModel.collection.updateOne({ _id: doc._id }, { $set: patch });
      updated += 1;
    }

    if (apply && !missingBcrypt) {
      const slotRes = await availabilityService.materializeDoctorSlots(doc._id, { now });
      slotsMaterialized += slotRes?.upsertedCount ?? 0;
    }
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    scanned: docs.length,
    wouldUpdate: apply ? 0 : wouldUpdate,
    updated,
    skippedAlreadyV1,
    missingBcryptCount,
    feeMultiplierUsed,
    slotsMaterialized,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to run legacy doctor migration in production.');
      process.exit(1);
    }

    const { apply, explicitMultiplier } = parseArgs(process.argv.slice(2));

    await import('dotenv/config');

    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to run legacy doctor migration in production.');
      process.exit(1);
    }

    const { loadConfig } = await import('../config/applicationConfig.js');
    const { connectDatabase, disconnectDatabase } = await import('../config/mongodb.js');

    const config = loadConfig();
    await connectDatabase(config.MONGODB_URI);

    try {
      const summary = await migrateLegacyDoctors({
        apply,
        explicitMultiplier,
      });
      console.log(JSON.stringify(summary));
    } finally {
      await disconnectDatabase();
    }
  })().catch((err) => {
    console.error('Migration failed:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
