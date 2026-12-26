// Responsibility: Verify patient profile photo upload, validation, rollback, cleanup, and audit rules on MongoMemoryReplSet.
// Input/Output: Real Express 5 app + replica set (only imageStorage faked) -> HTTP, MongoDB, and AuditEvent assertions.
// Invariant: Zero internal DB/Multer/magic-byte mocks; asserts strict RBAC, rollback on DB failure, and zero secret/PII leaks.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { createAuthService, hashPassword, signAccessToken } from '../../services/authService.js';
import { AppError } from '../../utils/appError.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AuditEvent from '../../models/auditEventModel.js';

// Minimal valid 1x1 PNG buffer (PNG magic bytes 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

// Minimal valid JPEG magic bytes buffer (FF D8 FF)
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

// Minimal valid WebP magic bytes buffer (RIFF....WEBP)
const VALID_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

let replSet;
let config;
let app;
let logger;

let patientUser;
let patientToken;
let patientInitialPasswordHash;
let adminUser;
let adminToken;
let doctorUser;
let doctorToken;

let uploadCounter = 0;
let uploadCalls = [];
let destroyedIds = [];
let shouldFailUpload = false;
let shouldFailDestroy = false;

const fakeImageStorage = {
  async upload(buffer, opts) {
    uploadCalls.push({ size: buffer.length, folder: opts?.folder });
    if (shouldFailUpload) {
      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Image upload service is temporarily unavailable.',
      );
    }
    uploadCounter += 1;
    const publicId = `slotcare/patients/fake-${uploadCounter}`;
    return {
      publicId,
      secureUrl: `https://res.cloudinary.com/demo/image/upload/${publicId}.png`,
      format: 'png',
      bytes: buffer.length,
    };
  },
  async destroy(publicId) {
    destroyedIds.push(publicId);
    if (shouldFailDestroy) {
      throw new Error('simulated cloudinary destroy failure');
    }
    return { destroyed: true };
  },
};

describe('Patient Profile Photo Upload Integration Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_patient_avatar_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4005',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'patient-avatar-test-jwt-secret-key-123456',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_avatar',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: 'patient_avatar_test_webhook_secret_12345',
      APP_TIMEZONE: 'Asia/Kolkata',
      HOLD_MINUTES: '10',
      CANCELLATION_WINDOW_MINUTES: '120',
      LOG_LEVEL: 'silent',
    });

    const sink = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    logger = createLogger(config, sink);

    await connectDatabase(mongoUri, logger);
    await Promise.all([User.init(), Doctor.init(), AuditEvent.init()]);

    patientInitialPasswordHash = await hashPassword('PatientPass!123');
    patientUser = await User.create({
      name: 'Riya Sharma',
      email: 'riya.patient@clinic.example',
      passwordHash: patientInitialPasswordHash,
      role: 'PATIENT',
      phone: '+91 9000011111',
      gender: 'FEMALE',
      dateOfBirth: new Date('1994-06-15T00:00:00.000Z'),
      address: {
        line1: '24 Residency Road',
        line2: 'Apt 3B',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560025',
      },
      active: true,
    });
    adminUser = await User.create({
      name: 'Clinic Admin',
      email: 'admin.avatar@clinic.example',
      passwordHash: patientInitialPasswordHash,
      role: 'ADMIN',
      active: true,
    });
    doctorUser = await Doctor.create({
      name: 'Dr. Avatar Tester',
      email: 'doc.avatar@clinic.example',
      passwordHash: patientInitialPasswordHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      qualifications: 'MBBS',
      experienceYears: 5,
      consultationFeeMinor: 50000,
      currency: 'INR',
      about: 'Demo clinician',
      profileImage: 'https://res.cloudinary.com/demo/image/upload/doc.png',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: true,
      tokenVersion: 1,
    });

    patientToken = signAccessToken({ id: patientUser._id, role: 'PATIENT', tokenVersion: 1 }, config);
    adminToken = signAccessToken({ id: adminUser._id, role: 'ADMIN', tokenVersion: 1 }, config);
    doctorToken = signAccessToken({ id: doctorUser._id, role: 'DOCTOR', tokenVersion: 1 }, config);

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: { imageStorage: fakeImageStorage },
    });
  }, 120_000);

  beforeEach(() => {
    uploadCalls = [];
    destroyedIds = [];
    shouldFailUpload = false;
    shouldFailDestroy = false;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. enforces RBAC (401 unauthenticated, 403 DOCTOR, 403 ADMIN) before touching imageStorage', async () => {
    const unauth = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .attach('image', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(unauth.status).toBe(401);

    const docRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${doctorToken}`)
      .attach('image', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(docRes.status).toBe(403);

    const adminRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', VALID_PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(adminRes.status).toBe(403);

    expect(uploadCalls.length).toBe(0);
  });

  it('2. rejects missing file, spoofed magic bytes, unsupported MIME, oversized file, and unexpected field with zero uploads', async () => {
    // Missing image -> 422 + fieldErrors.image
    const missing = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('VALIDATION_FAILED');
    expect(missing.body.fieldErrors?.image?.length).toBeGreaterThan(0);

    // Fake .png containing plain text -> 422
    const spoofed = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', Buffer.from('not a real png file'), {
        filename: 'spoof.png',
        contentType: 'image/png',
      });
    expect(spoofed.status).toBe(422);
    expect(spoofed.body.fieldErrors?.image?.length).toBeGreaterThan(0);

    // Unsupported MIME type -> 422
    const svgRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', Buffer.from('<svg></svg>'), {
        filename: 'vector.svg',
        contentType: 'image/svg+xml',
      });
    expect(svgRes.status).toBe(422);
    expect(svgRes.body.fieldErrors?.image?.length).toBeGreaterThan(0);

    // Oversized > 2 MB -> 413
    const bigBuf = Buffer.concat([VALID_PNG, Buffer.alloc(2 * 1024 * 1024 + 128)]);
    const oversized = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', bigBuf, { filename: 'huge.png', contentType: 'image/png' });
    expect(oversized.status).toBe(413);
    expect(oversized.body.code).toBe('PAYLOAD_TOO_LARGE');

    // Unexpected field name -> 400
    const badField = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('avatar', VALID_PNG, { filename: 'wrong.png', contentType: 'image/png' });
    expect(badField.status).toBe(400);
    expect(badField.body.code).toBe('BAD_REQUEST');

    expect(uploadCalls.length).toBe(0);
    expect(await AuditEvent.countDocuments({ action: 'PATIENT_AVATAR_UPDATED' })).toBe(0);
  });

  it('3. handles Cloudinary upload failure, DB rollback cleanup, and missing/inactive account guard safely', async () => {
    // Upload rejection leaves profile unchanged and writes zero audit events
    shouldFailUpload = true;
    const failRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_PNG, { filename: 'fail.png', contentType: 'image/png' });
    shouldFailUpload = false;
    expect(failRes.status).toBe(503);
    expect(failRes.body.code).toBe('SERVICE_UNAVAILABLE');
    expect((await User.findById(patientUser._id)).profileImage).toBe('');
    expect(await AuditEvent.countDocuments({ action: 'PATIENT_AVATAR_UPDATED' })).toBe(0);

    // Forced DB update error after upload cleans up newly uploaded asset
    const spyErr = vi.spyOn(User, 'findOneAndUpdate').mockImplementationOnce(() => ({
      select: async () => {
        throw new Error('Simulated DB write error');
      },
    }));
    const dbErrRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_PNG, { filename: 'rollback.png', contentType: 'image/png' });
    expect(dbErrRes.status).toBe(500);
    expect(dbErrRes.body.code).toBe('INTERNAL_ERROR');
    expect(dbErrRes.body.message).not.toContain('Simulated DB write error');
    expect(spyErr).toHaveBeenCalledTimes(1);
    expect(destroyedIds.length).toBe(1);
    expect(destroyedIds[0]).toBe(`slotcare/patients/fake-${uploadCounter}`);
    spyErr.mockRestore();

    // Forced DB update miss (null) after upload returns 404 and cleans up newly uploaded asset
    destroyedIds = [];
    const spyNull = vi.spyOn(User, 'findOneAndUpdate').mockImplementationOnce(() => ({
      select: async () => null,
    }));
    const dbMissRes = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_PNG, { filename: 'miss.png', contentType: 'image/png' });
    expect(dbMissRes.status).toBe(404);
    expect(spyNull).toHaveBeenCalledTimes(1);
    expect(destroyedIds.length).toBe(1);
    expect(destroyedIds[0]).toBe(`slotcare/patients/fake-${uploadCounter}`);
    spyNull.mockRestore();

    // Missing/inactive patient rejected BEFORE calling Cloudinary upload
    uploadCalls = [];
    const authService = createAuthService({ config, imageStorage: fakeImageStorage, logger });
    await expect(
      authService.updatePatientAvatar({
        userId: new mongoose.Types.ObjectId(),
        file: { buffer: VALID_PNG, mimetype: 'image/png', detectedImageFormat: 'png' },
        requestId: 'req-missing-patient',
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(uploadCalls.length).toBe(0);
  });

  it('4. uploads, replaces (destroying only old publicId), tolerates cleanup error, audits safely, and blocks PATCH /me URL injection', async () => {
    // First upload (PNG)
    const first = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_PNG, { filename: '../../../evil-name.png', contentType: 'image/png' });
    expect(first.status).toBe(200);
    expect(uploadCalls.length).toBe(1);
    expect(uploadCalls[0].folder).toBe('slotcare/patients');
    expect(destroyedIds.length).toBe(0);

    const firstAccount = first.body.data.account;
    const firstUrl = firstAccount.profileImage;
    expect(firstUrl).toContain('slotcare/patients/fake-');
    expect(firstAccount).not.toHaveProperty('passwordHash');
    expect(firstAccount).not.toHaveProperty('tokenVersion');
    expect(firstAccount).not.toHaveProperty('profileImagePublicId');

    // Persisted via GET /api/v1/auth/me with all other fields intact
    const me1 = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(me1.status).toBe(200);
    expect(me1.body.data.account.profileImage).toBe(firstUrl);
    expect(me1.body.data.account.name).toBe('Riya Sharma');
    expect(me1.body.data.account.email).toBe('riya.patient@clinic.example');
    expect(me1.body.data.account.phone).toBe('+91 9000011111');
    expect(me1.body.data.account.gender).toBe('FEMALE');
    expect(me1.body.data.account.address.city).toBe('Bengaluru');
    expect(me1.body.data.account.role).toBe('PATIENT');
    expect(me1.body.data.account).not.toHaveProperty('profileImagePublicId');

    const dbAfterFirst = await User.findById(patientUser._id).select(
      '+passwordHash +tokenVersion +profileImagePublicId',
    );
    const firstPublicId = dbAfterFirst.profileImagePublicId;
    expect(firstPublicId).toBeTruthy();
    expect(dbAfterFirst.passwordHash).toBe(patientInitialPasswordHash);
    expect(dbAfterFirst.tokenVersion).toBe(1);
    // toJSON must strip profileImagePublicId even when explicitly selected
    expect(dbAfterFirst.toJSON()).not.toHaveProperty('profileImagePublicId');

    const firstAudit = await AuditEvent.findOne({
      entityType: 'user',
      entityId: patientUser._id,
      action: 'PATIENT_AVATAR_UPDATED',
    });
    expect(firstAudit).toBeTruthy();
    expect(firstAudit.actorRole).toBe('PATIENT');
    expect(firstAudit.safeAfter).toEqual({ hadPreviousImage: false });
    const serializedAudit = JSON.stringify(firstAudit.toJSON());
    expect(serializedAudit).not.toContain('riya.patient@clinic.example');
    expect(serializedAudit).not.toContain('Riya Sharma');
    expect(serializedAudit).not.toContain(firstPublicId);
    expect(serializedAudit).not.toContain(firstUrl);

    // Second upload (JPEG) replaces photo and destroys ONLY the previous publicId
    uploadCalls = [];
    destroyedIds = [];
    const second = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_JPEG, { filename: 'portrait.jpg', contentType: 'image/jpeg' });
    expect(second.status).toBe(200);
    const secondUrl = second.body.data.account.profileImage;
    expect(secondUrl).not.toBe(firstUrl);
    expect(second.body.data.account).not.toHaveProperty('profileImagePublicId');

    const dbAfterSecond = await User.findById(patientUser._id).select('+profileImagePublicId');
    const secondPublicId = dbAfterSecond.profileImagePublicId;
    expect(secondPublicId).not.toBe(firstPublicId);
    expect(destroyedIds).toEqual([firstPublicId]);
    expect(destroyedIds).not.toContain(secondPublicId);

    // Third upload (WebP) still returns 200 even when old-asset destroy throws
    destroyedIds = [];
    shouldFailDestroy = true;
    const third = await request(app)
      .patch('/api/v1/auth/me/avatar')
      .set('Authorization', `Bearer ${patientToken}`)
      .attach('image', VALID_WEBP, { filename: 'modern.webp', contentType: 'image/webp' });
    shouldFailDestroy = false;
    expect(third.status).toBe(200);
    const thirdUrl = third.body.data.account.profileImage;
    expect(thirdUrl).not.toBe(secondUrl);
    expect(destroyedIds).toEqual([secondPublicId]);

    const audits = await AuditEvent.find({
      entityType: 'user',
      entityId: patientUser._id,
      action: 'PATIENT_AVATAR_UPDATED',
    }).sort({ createdAt: 1 });
    expect(audits.length).toBe(3);
    expect(audits[1].safeAfter).toEqual({ hadPreviousImage: true });
    expect(audits[2].safeAfter).toEqual({ hadPreviousImage: true });

    // PATCH /api/v1/auth/me strips direct image URL / publicId injection
    const injectRes = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        name: 'Riya Sharma Updated',
        profileImage: 'https://evil.example/injected.png',
        image: 'https://evil.example/injected2.png',
        profileImagePublicId: 'injected/public-id',
      });
    expect(injectRes.status).toBe(200);
    expect(injectRes.body.data.account.name).toBe('Riya Sharma Updated');
    expect(injectRes.body.data.account.profileImage).toBe(thirdUrl);

    const dbFinal = await User.findById(patientUser._id).select('+profileImagePublicId');
    expect(dbFinal.profileImage).toBe(thirdUrl);
    expect(dbFinal.profileImagePublicId).not.toBe('injected/public-id');
  });
});
