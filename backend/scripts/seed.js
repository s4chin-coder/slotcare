// Responsibility: Idempotently seed synthetic demo ADMIN, PATIENT, DOCTOR accounts and materialized availability slots.
// Input/Output: env SEED_ADMIN_PASSWORD & SEED_DEMO_PASSWORD -> summary counts only; refuses production execution.
// Invariant: Zero hardcoded passwords, never overwrites existing records, and never prints secrets or connection URIs.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import User from '../models/userModel.js';
import Doctor from '../models/doctorModel.js';
import { hashPassword } from '../services/authService.js';
import { createAvailabilityService } from '../services/availabilityService.js';

const BCRYPT_MAX_UTF8_BYTES = 72;
const SEED_SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ASSETS_DIR = path.resolve(SEED_SCRIPT_DIR, '../../frontend/src/assets');
const CLOUDINARY_DOCTOR_FOLDER = 'slotcare/doctors';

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
  seedImageFile,
  seedPublicId,
  uploadSeedImage,
  password,
  now,
}) {
  let doc = await doctorModel.findOne({ email });
  let created = false;

  if (!doc) {
    let profileImage = '';
    let profileImagePublicId = '';

    if (
      seedImageFile &&
      seedPublicId &&
      process.env.NODE_ENV !== 'test' &&
      typeof uploadSeedImage === 'function'
    ) {
      const filePath = path.join(FRONTEND_ASSETS_DIR, seedImageFile);
      const uploaded = await uploadSeedImage({ filePath, publicId: seedPublicId });
      if (uploaded?.secureUrl) {
        profileImage = uploaded.secureUrl;
        profileImagePublicId = uploaded.publicId || '';
      }
    }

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
      profileImage,
      profileImagePublicId,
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
  uploadSeedImage = null,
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
    {
      email: 'dr.richard.james.demo@slotcare.example',
      name: 'Dr. Richard James',
      speciality: 'General physician',
      consultationFeeMinor: 40000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Outpatient primary care, preventive check-ups, and routine consultations.',
      seedImageFile: 'doc1.png',
      seedPublicId: 'seed-doc1',
    },
    {
      email: 'dr.emily.larson.demo@slotcare.example',
      name: 'Dr. Emily Larson',
      speciality: 'Gynecologist',
      consultationFeeMinor: 60000,
      qualifications: 'MBBS',
      experienceYears: 3,
      about: 'Women’s health consultations, preventive screenings, and follow-up visits.',
      seedImageFile: 'doc2.png',
      seedPublicId: 'seed-doc2',
    },
    {
      email: 'dr.sarah.patel.demo@slotcare.example',
      name: 'Dr. Sarah Patel',
      speciality: 'Dermatologist',
      consultationFeeMinor: 45000,
      qualifications: 'MBBS',
      experienceYears: 1,
      about: 'Skin, hair, and allergy consultations for common outpatient concerns.',
      seedImageFile: 'doc3.png',
      seedPublicId: 'seed-doc3',
    },
    {
      email: 'dr.christopher.lee.demo@slotcare.example',
      name: 'Dr. Christopher Lee',
      speciality: 'Pediatricians',
      consultationFeeMinor: 50000,
      qualifications: 'MBBS',
      experienceYears: 2,
      about: 'Child growth monitoring, routine immunizations, and pediatric check-ups.',
      seedImageFile: 'doc4.png',
      seedPublicId: 'seed-doc4',
    },
    {
      email: 'dr.jennifer.garcia.demo@slotcare.example',
      name: 'Dr. Jennifer Garcia',
      speciality: 'Neurologist',
      consultationFeeMinor: 90000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Outpatient headache, migraine, and general neurological evaluations.',
      seedImageFile: 'doc5.png',
      seedPublicId: 'seed-doc5',
    },
    {
      email: 'dr.andrew.williams.demo@slotcare.example',
      name: 'Dr. Andrew Williams',
      speciality: 'Neurologist',
      consultationFeeMinor: 100000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Follow-up care for sleep, balance, and peripheral nerve symptoms.',
      seedImageFile: 'doc6.png',
      seedPublicId: 'seed-doc6',
    },
    {
      email: 'dr.christopher.davis.demo@slotcare.example',
      name: 'Dr. Christopher Davis',
      speciality: 'General physician',
      consultationFeeMinor: 55000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Adult outpatient medicine, lifestyle guidance, and chronic care reviews.',
      seedImageFile: 'doc7.png',
      seedPublicId: 'seed-doc7',
    },
    {
      email: 'dr.timothy.white.demo@slotcare.example',
      name: 'Dr. Timothy White',
      speciality: 'Gynecologist',
      consultationFeeMinor: 75000,
      qualifications: 'MBBS',
      experienceYears: 3,
      about: 'Outpatient gynecological assessments and reproductive wellness visits.',
      seedImageFile: 'doc8.png',
      seedPublicId: 'seed-doc8',
    },
    {
      email: 'dr.ava.mitchell.demo@slotcare.example',
      name: 'Dr. Ava Mitchell',
      speciality: 'Dermatologist',
      consultationFeeMinor: 50000,
      qualifications: 'MBBS',
      experienceYears: 1,
      about: 'Acne care, eczema management, and routine dermatology check-ups.',
      seedImageFile: 'doc9.png',
      seedPublicId: 'seed-doc9',
    },
    {
      email: 'dr.jeffrey.king.demo@slotcare.example',
      name: 'Dr. Jeffrey King',
      speciality: 'Pediatricians',
      consultationFeeMinor: 65000,
      qualifications: 'MBBS',
      experienceYears: 2,
      about: 'Infant wellness visits, seasonal care, and parent guidance consultations.',
      seedImageFile: 'doc10.png',
      seedPublicId: 'seed-doc10',
    },
    {
      email: 'dr.zoe.kelly.demo@slotcare.example',
      name: 'Dr. Zoe Kelly',
      speciality: 'Gastroenterologist',
      consultationFeeMinor: 85000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Digestive health consultations, acidity care, and GI follow-up visits.',
      seedImageFile: 'doc11.png',
      seedPublicId: 'seed-doc11',
    },
    {
      email: 'dr.patrick.harris.demo@slotcare.example',
      name: 'Dr. Patrick Harris',
      speciality: 'Neurologist',
      consultationFeeMinor: 120000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Specialized outpatient neurology reviews and long-term care planning.',
      seedImageFile: 'doc12.png',
      seedPublicId: 'seed-doc12',
    },
    {
      email: 'dr.chloe.evans.demo@slotcare.example',
      name: 'Dr. Chloe Evans',
      speciality: 'General physician',
      consultationFeeMinor: 60000,
      qualifications: 'MBBS',
      experienceYears: 4,
      about: 'Family health check-ups, fever clinics, and preventive outpatient care.',
      seedImageFile: 'doc13.png',
      seedPublicId: 'seed-doc13',
    },
    {
      email: 'dr.ryan.martinez.demo@slotcare.example',
      name: 'Dr. Ryan Martinez',
      speciality: 'Gynecologist',
      consultationFeeMinor: 80000,
      qualifications: 'MBBS',
      experienceYears: 3,
      about: 'Antenatal follow-ups and routine outpatient gynecology appointments.',
      seedImageFile: 'doc14.png',
      seedPublicId: 'seed-doc14',
    },
    {
      email: 'dr.amelia.hill.demo@slotcare.example',
      name: 'Dr. Amelia Hill',
      speciality: 'Dermatologist',
      consultationFeeMinor: 70000,
      qualifications: 'MBBS',
      experienceYears: 1,
      about: 'Preventive skin checks, sensitivity care, and outpatient dermatology visits.',
      seedImageFile: 'doc15.png',
      seedPublicId: 'seed-doc15',
    },
  ];

  let doctorsCreated = 0;
  let doctorsExisting = 0;
  let slotsUpserted = 0;

  for (const doctorSpec of demoDoctors) {
    const res = await ensureDoctor({
      doctorModel,
      availabilityService,
      uploadSeedImage,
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
    const { configureCloudinary } = await import('../config/cloudinary.js');
    const { connectDatabase, disconnectDatabase } = await import('../config/mongodb.js');
    const { createLogger } = await import('../app.js');

    const config = loadConfig();
    const logger = createLogger(config);
    const cloudinaryClient = configureCloudinary(config);

    const uploadSeedImage = async ({ filePath, publicId }) => {
      const result = await cloudinaryClient.uploader.upload(filePath, {
        resource_type: 'image',
        folder: CLOUDINARY_DOCTOR_FOLDER,
        public_id: publicId,
        allowed_formats: ['jpg', 'png', 'webp'],
        overwrite: false,
        transformation: [
          {
            width: 512,
            height: 512,
            crop: 'limit',
            fetch_format: 'auto',
            quality: 'auto',
          },
        ],
      });
      return {
        publicId: result.public_id,
        secureUrl: result.secure_url,
      };
    };

    try {
      await connectDatabase(config.MONGODB_URI, logger);
      const summary = await seedDemoData({
        uploadSeedImage,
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
