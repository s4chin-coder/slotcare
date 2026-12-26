// Responsibility: Idempotently seed synthetic demo ADMIN, PATIENT, DOCTOR accounts and materialized availability slots.
// Input/Output: env SEED_ADMIN_PASSWORD & SEED_DEMO_PASSWORD -> summary counts only; refuses production execution.
// Invariant: Zero hardcoded passwords, never overwrites existing records, and never prints secrets or connection URIs.

import { pathToFileURL } from 'node:url';
import User from '../models/userModel.js';
import Doctor from '../models/doctorModel.js';
import { hashPassword } from '../services/authService.js';
import { createAvailabilityService } from '../services/availabilityService.js';

const BCRYPT_MAX_UTF8_BYTES = 72;

const DEFAULT_WEEKLY_HOURS = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  startTime: '09:00',
  endTime: '17:00',
  slotDurationMinutes: 30,
  breaks: [{ startTime: '13:00', endTime: '14:00' }],
}));

function isValidSeedPassword(value) {
  return (
    typeof value === 'string' &&
    value.length >= 8 &&
    Buffer.byteLength(value, 'utf8') <= BCRYPT_MAX_UTF8_BYTES
  );
}

async function ensureUser({ userModel, email, name, role, password }) {
  const existing = await userModel.findOne({ email });
  if (existing) {
    return { created: false, user: existing };
  }

  const passwordHash = await hashPassword(password);
  const created = await userModel.create({
    name,
    email,
    passwordHash,
    role,
    active: true,
  });

  return { created: true, user: created };
}

async function ensureDoctor({
  doctorModel,
  availabilityService,
  email,
  name,
  speciality,
  consultationFeeMinor,
  qualifications,
  experienceYears,
  about,
  password,
  now,
}) {
  let doc = await doctorModel.findOne({ email });
  let created = false;

  if (!doc) {
    const passwordHash = await hashPassword(password);
    doc = await doctorModel.create({
      name,
      email,
      passwordHash,
      role: 'DOCTOR',
      speciality,
      qualifications,
      experienceYears,
      consultationFeeMinor,
      currency: 'INR',
      about,
      active: true,
      acceptingBookings: true,
      timezone: 'Asia/Kolkata',
      schedule: {
        weeklyHours: DEFAULT_WEEKLY_HOURS,
        leaveRanges: [],
      },
      scheduleVersion: 1,
    });
    created = true;
  }

  const slotSummary = await availabilityService.materializeDoctorSlots(doc._id, { now });
  return {
    created,
    slotsUpserted: slotSummary?.upsertedCount ?? 0,
  };
}

export async function seedDemoData({
  userModel = User,
  doctorModel = Doctor,
  availabilityService = createAvailabilityService(),
  adminPassword,
  demoPassword,
  now = new Date(),
}) {
  if (!isValidSeedPassword(adminPassword) || !isValidSeedPassword(demoPassword)) {
    throw new Error('Seed passwords must be 8 characters minimum and at most 72 UTF-8 bytes.');
  }

  const adminRes = await ensureUser({
    userModel,
    email: 'admin.demo@slotcare.example',
    name: 'Demo Admin',
    role: 'ADMIN',
    password: adminPassword,
  });

  const patientRes = await ensureUser({
    userModel,
    email: 'patient.demo@slotcare.example',
    name: 'Demo Patient',
    role: 'PATIENT',
    password: demoPassword,
  });

  const demoDoctors = [
    {
      email: 'dr.meera.demo@slotcare.example',
      name: 'Dr. Meera Nair',
      speciality: 'General physician',
      consultationFeeMinor: 50000,
      qualifications: 'MBBS, MD (General Medicine)',
      experienceYears: 9,
      about: 'Synthetic demo profile for outpatient general medicine scheduling.',
    },
    {
      email: 'dr.arjun.demo@slotcare.example',
      name: 'Dr. Arjun Rao',
      speciality: 'Dermatologist',
      consultationFeeMinor: 70000,
      qualifications: 'MBBS, DDVL',
      experienceYears: 7,
      about: 'Synthetic demo profile for outpatient dermatology scheduling.',
    },
  ];

  let doctorsCreated = 0;
  let doctorsExisting = 0;
  let slotsUpserted = 0;

  for (const doctorSpec of demoDoctors) {
    const res = await ensureDoctor({
      doctorModel,
      availabilityService,
      ...doctorSpec,
      password: demoPassword,
      now,
    });
    if (res.created) {
      doctorsCreated += 1;
    } else {
      doctorsExisting += 1;
    }
    slotsUpserted += res.slotsUpserted;
  }

  return {
    usersCreated: (adminRes.created ? 1 : 0) + (patientRes.created ? 1 : 0),
    usersExisting: (adminRes.created ? 0 : 1) + (patientRes.created ? 0 : 1),
    doctorsCreated,
    doctorsExisting,
    slotsUpserted,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to run demo seed script in production.');
      process.exit(1);
    }

    await import('dotenv/config');

    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to run demo seed script in production.');
      process.exit(1);
    }

    const missingOrInvalid = [];
    if (!isValidSeedPassword(process.env.SEED_ADMIN_PASSWORD)) {
      missingOrInvalid.push('SEED_ADMIN_PASSWORD');
    }
    if (!isValidSeedPassword(process.env.SEED_DEMO_PASSWORD)) {
      missingOrInvalid.push('SEED_DEMO_PASSWORD');
    }
    if (missingOrInvalid.length > 0) {
      console.error(
        `Missing or invalid seed environment variables (8+ chars, <=72 UTF-8 bytes): ${missingOrInvalid.join(', ')}`,
      );
      process.exit(1);
    }

    const { loadConfig } = await import('../config/applicationConfig.js');
    const { connectDatabase, disconnectDatabase } = await import('../config/mongodb.js');
    const { createLogger } = await import('../app.js');

    const config = loadConfig();
    const logger = createLogger(config);

    try {
      await connectDatabase(config.MONGODB_URI, logger);
      const summary = await seedDemoData({
        adminPassword: process.env.SEED_ADMIN_PASSWORD,
        demoPassword: process.env.SEED_DEMO_PASSWORD,
      });
      logger.info({ summary }, 'synthetic demo seed complete');
    } finally {
      await disconnectDatabase();
    }
  })().catch((err) => {
    console.error('Seed failed:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
