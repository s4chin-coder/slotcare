// Responsibility: Integration test suite verifying env-gated one-click demo login and shared demo doctor deletion guards.
// Input/Output: MongoMemoryReplSet + Supertest requests -> asserts 403/404/422/200 envelopes, RBAC isolation, audits, and delete guard.
// Invariant: Zero hardcoded passwords (random runtime secrets only) and zero external network calls.

import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { loadConfig } from '../../config/applicationConfig.js';
import { createApp, createLogger } from '../../app.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import { hashPassword } from '../../services/authService.js';

function createSilentLogger(config) {
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  return createLogger(config, sink);
}

function buildConfig(mongoUri, overrides = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '4009',
    MONGODB_URI: mongoUri,
    JWT_SECRET: crypto.randomBytes(24).toString('hex'),
    JWT_ISSUER: 'slotcare-api-test',
    JWT_AUDIENCE: 'slotcare-clients-test',
    CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
    CLOUDINARY_NAME: 'demo-cloud',
    CLOUDINARY_API_KEY: 'demo-key',
    CLOUDINARY_SECRET_KEY: 'demo-secret',
    RAZORPAY_KEY_ID: 'rzp_test_demologin',
    RAZORPAY_KEY_SECRET: 'demo_rp_secret',
    RAZORPAY_WEBHOOK_SECRET: 'demo_webhook_secret_key',
    APP_TIMEZONE: 'Asia/Kolkata',
    HOLD_MINUTES: '10',
    CANCELLATION_WINDOW_MINUTES: '120',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

describe('Demo Login & Shared Demo Doctor Guard Integration Suite (MongoMemoryReplSet)', () => {
  let replSet;
  let mongoUri;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    mongoUri = replSet.getUri('slotcare_demo_login_test');
    await mongoose.connect(mongoUri);
    await Promise.all([User.syncIndexes(), Doctor.syncIndexes(), AuditEvent.syncIndexes()]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (replSet) {
      await replSet.stop();
    }
  });

  it('1. stays disabled by default: demo-config reports false and demo-login returns 403 DEMO_LOGIN_DISABLED', async () => {
    const config = buildConfig(mongoUri, {
      DEMO_LOGIN_ENABLED: 'false',
      DEMO_ADMIN_EMAIL: 'admin.demo@slotcare.example',
      DEMO_PATIENT_EMAIL: 'patient.demo@slotcare.example',
    });
    const app = createApp({
      config,
      logger: createSilentLogger(config),
      isDatabaseReady: () => mongoose.connection.readyState === 1,
    });

    const cfgRes = await request(app).get('/api/v1/auth/demo-config');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.data).toEqual({ enabled: false, roles: [] });
    expect(cfgRes.body.requestId).toBeTruthy();

    const loginRes = await request(app)
      .post('/api/v1/auth/demo-login')
      .send({ role: 'PATIENT' });
    expect(loginRes.status).toBe(403);
    expect(loginRes.body.code).toBe('DEMO_LOGIN_DISABLED');
    expect(loginRes.body.requestId).toBeTruthy();
  });

  it('2. issues real role-scoped JWTs, enforces RBAC, validates payloads, omits secrets, and writes redacted audits', async () => {
    const passwordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));

    const adminEmail = 'admin.demo@slotcare.example';
    const patientEmail = 'patient.demo@slotcare.example';
    const demoDoctorEmail = 'dr.meera.demo@slotcare.example';

    await User.create([
      { name: 'Demo Admin', email: adminEmail, passwordHash, role: 'ADMIN', active: true },
      { name: 'Demo Patient', email: patientEmail, passwordHash, role: 'PATIENT', active: true },
    ]);

    await Doctor.create({
      name: 'Dr. Meera Nair',
      email: demoDoctorEmail,
      passwordHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      consultationFeeMinor: 50000,
      currency: 'INR',
      active: true,
      acceptingBookings: true,
      timezone: 'Asia/Kolkata',
    });

    const config = buildConfig(mongoUri, {
      DEMO_LOGIN_ENABLED: 'true',
      DEMO_ADMIN_EMAIL: adminEmail,
      DEMO_PATIENT_EMAIL: patientEmail,
      DEMO_DOCTOR_EMAIL: '',
    });
    const app = createApp({
      config,
      logger: createSilentLogger(config),
      isDatabaseReady: () => mongoose.connection.readyState === 1,
    });

    const cfgRes = await request(app).get('/api/v1/auth/demo-config');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.data).toEqual({
      enabled: true,
      roles: ['PATIENT', 'DOCTOR', 'ADMIN'],
    });
    expect(JSON.stringify(cfgRes.body)).not.toContain('.example');

    // Invalid role & extra injected field -> 422
    const badRoleRes = await request(app)
      .post('/api/v1/auth/demo-login')
      .send({ role: 'SUPERADMIN' });
    expect(badRoleRes.status).toBe(422);
    expect(badRoleRes.body.code).toBe('VALIDATION_FAILED');

    const extraFieldRes = await request(app)
      .post('/api/v1/auth/demo-login')
      .send({ role: 'PATIENT', email: adminEmail });
    expect(extraFieldRes.status).toBe(422);
    expect(extraFieldRes.body.code).toBe('VALIDATION_FAILED');

    // Real JWTs for all 3 roles
    const patientLogin = await request(app).post('/api/v1/auth/demo-login').send({ role: 'PATIENT' });
    const doctorLogin = await request(app).post('/api/v1/auth/demo-login').send({ role: 'DOCTOR' });
    const adminLogin = await request(app).post('/api/v1/auth/demo-login').send({ role: 'ADMIN' });

    for (const res of [patientLogin, doctorLogin, adminLogin]) {
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toBeTruthy();
      expect(res.body.data.expiresInSeconds).toBe(900);
      expect(res.body.data.account).not.toHaveProperty('passwordHash');
      expect(res.body.data.account).not.toHaveProperty('profileImagePublicId');
      expect(res.body.data.account).not.toHaveProperty('tokenVersion');
    }

    const patientToken = patientLogin.body.data.accessToken;
    const doctorToken = doctorLogin.body.data.accessToken;
    const adminToken = adminLogin.body.data.accessToken;

    // Own protected endpoints succeed
    expect(
      (await request(app).get('/api/v1/appointments/mine').set('Authorization', `Bearer ${patientToken}`)).status,
    ).toBe(200);
    expect(
      (await request(app).get('/api/v1/appointments/doctor').set('Authorization', `Bearer ${doctorToken}`)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/v1/clinic/admin/analytics')
          .query({
            from: new Date(Date.now() - 86_400_000).toISOString(),
            to: new Date().toISOString(),
          })
          .set('Authorization', `Bearer ${adminToken}`)
      ).status,
    ).toBe(200);

    // Cross-role RBAC denied with 403
    expect(
      (
        await request(app)
          .get('/api/v1/clinic/admin/analytics')
          .query({
            from: new Date(Date.now() - 86_400_000).toISOString(),
            to: new Date().toISOString(),
          })
          .set('Authorization', `Bearer ${patientToken}`)
      ).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/appointments/mine').set('Authorization', `Bearer ${doctorToken}`)).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/appointments/doctor').set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(403);

    // Audit events recorded with role only (no emails/tokens/passwords)
    const audits = await AuditEvent.find({ action: 'DEMO_LOGIN_ISSUED' }).lean();
    expect(audits.length).toBe(3);
    for (const ev of audits) {
      const serialized = JSON.stringify(ev);
      expect(serialized).not.toContain(adminEmail);
      expect(serialized).not.toContain(patientEmail);
      expect(serialized).not.toContain(demoDoctorEmail);
      expect(serialized).not.toContain('password');
      expect(ev.safeAfter).toEqual({ role: ev.actorRole });
    }
  });

  it('3. returns 404 DEMO_ACCOUNT_UNAVAILABLE when target account is missing or doctor lacks .demo@slotcare.example suffix', async () => {
    await User.deleteMany({});
    await Doctor.deleteMany({});

    const passwordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
    await Doctor.create({
      name: 'Dr. Real Example',
      email: 'real.clinician@other.example',
      passwordHash,
      role: 'DOCTOR',
      speciality: 'Neurologist',
      consultationFeeMinor: 60000,
      currency: 'INR',
      active: true,
      acceptingBookings: true,
      timezone: 'Asia/Kolkata',
    });

    const config = buildConfig(mongoUri, {
      DEMO_LOGIN_ENABLED: 'true',
      DEMO_ADMIN_EMAIL: 'missing.demo@slotcare.example',
      DEMO_PATIENT_EMAIL: 'missing.patient.demo@slotcare.example',
      DEMO_DOCTOR_EMAIL: '',
    });
    const app = createApp({
      config,
      logger: createSilentLogger(config),
      isDatabaseReady: () => mongoose.connection.readyState === 1,
    });

    for (const role of ['ADMIN', 'PATIENT', 'DOCTOR']) {
      const res = await request(app).post('/api/v1/auth/demo-login').send({ role });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('DEMO_ACCOUNT_UNAVAILABLE');
    }
  });

  it('4. blocks deleting shared .demo@slotcare.example doctors when DEMO_PROTECT_SHARED_DOCTORS=true while allowing non-demo deletion', async () => {
    await User.deleteMany({});
    await Doctor.deleteMany({});

    const passwordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
    await User.create({
      name: 'Demo Admin',
      email: 'admin.demo@slotcare.example',
      passwordHash,
      role: 'ADMIN',
      active: true,
    });

    const sharedDoc = await Doctor.create({
      name: 'Dr. Shared Demo',
      email: 'dr.shared.demo@slotcare.example',
      passwordHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      consultationFeeMinor: 50000,
      currency: 'INR',
      active: true,
      acceptingBookings: false,
      timezone: 'Asia/Kolkata',
    });

    const customDoc = await Doctor.create({
      name: 'Dr. Sandbox Added',
      email: 'sandbox.custom@clinic.example',
      passwordHash,
      role: 'DOCTOR',
      speciality: 'Dermatologist',
      consultationFeeMinor: 60000,
      currency: 'INR',
      active: true,
      acceptingBookings: true,
      timezone: 'Asia/Kolkata',
    });

    const config = buildConfig(mongoUri, {
      DEMO_LOGIN_ENABLED: 'true',
      DEMO_ADMIN_EMAIL: 'admin.demo@slotcare.example',
      DEMO_DOCTOR_EMAIL: sharedDoc.email,
      DEMO_PROTECT_SHARED_DOCTORS: 'true',
    });
    const app = createApp({
      config,
      logger: createSilentLogger(config),
      isDatabaseReady: () => mongoose.connection.readyState === 1,
    });

    // Explicit DEMO_DOCTOR_EMAIL allows paused doctor demo login (Task 3 parity)
    const pausedDoctorLogin = await request(app).post('/api/v1/auth/demo-login').send({ role: 'DOCTOR' });
    expect(pausedDoctorLogin.status).toBe(200);
    expect(pausedDoctorLogin.body.data.account.acceptingBookings).toBe(false);

    const adminLogin = await request(app).post('/api/v1/auth/demo-login').send({ role: 'ADMIN' });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.data.accessToken;

    // Shared demo doctor cannot be deleted
    const blockedRes = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${sharedDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Attempt sandbox delete' });
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.code).toBe('DEMO_ACTION_RESTRICTED');

    // Non-demo doctor can still be deleted normally
    const allowedRes = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${customDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Cleanup added sandbox doctor' });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body.data.doctor.deletedAt).toBeTruthy();
  });
});
