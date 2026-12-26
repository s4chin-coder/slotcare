// Responsibility: Verify Admin add, list, edit, and transactional soft-delete doctor endpoints on MongoMemoryReplSet.
// Input/Output: Real Express 5 app + replica set (only imageStorage & razorpayClient faked) -> HTTP & DB assertions.
// Invariant: Zero internal DB/service/transaction mocks; validates real multipart uploads, JWT revocation, and late webhooks.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { buildSignedWebhookRequest } from '../../scripts/simulateRazorpayWebhook.js';
import { hashPassword, signAccessToken } from '../../services/authService.js';
import { AppError } from '../../utils/appError.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Payment from '../../models/paymentModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';

const WEBHOOK_SECRET = 'admin_doc_test_webhook_secret_12345';

// Minimal valid 1x1 PNG buffer (real PNG magic bytes 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

// Minimal valid JPEG magic bytes buffer
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

let replSet;
let config;
let app;
let adminToken;
let adminUser;
let patientUser;
let patientToken;
let uploadCounter = 0;
let uploadCalls = [];
let destroyedIds = [];
let shouldFailUpload = false;

const fakeImageStorage = {
  async upload(buffer, opts) {
    uploadCalls.push({ size: buffer.length, folder: opts?.folder });
    if (shouldFailUpload) {
      throw AppError.serviceUnavailable('SERVICE_UNAVAILABLE', 'Image upload service is temporarily unavailable.');
    }
    uploadCounter += 1;
    return {
      publicId: `slotcare/doctors/fake-${uploadCounter}`,
      secureUrl: `https://res.cloudinary.com/demo/image/upload/fake-${uploadCounter}.png`,
      format: 'png',
      bytes: buffer.length,
    };
  },
  async destroy(publicId) {
    destroyedIds.push(publicId);
    return { destroyed: true };
  },
};

const fakeRazorpayClient = {
  orders: {
    async create(payload) {
      return {
        id: `order_admin_doc_${Date.now()}`,
        amount: payload.amount,
        currency: payload.currency,
        receipt: payload.receipt,
      };
    },
  },
};

async function sendSignedWebhook(signed) {
  return request(app)
    .post('/api/v1/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signed.headers['x-razorpay-signature'])
    .set('x-razorpay-event-id', signed.headers['x-razorpay-event-id'])
    .send(signed.rawBody.toString('utf8'));
}

function attachValidDoctorFields(req, overrides = {}) {
  const fields = {
    name: 'Dr. Kavita Sen',
    email: 'dr.kavita@clinic.example',
    password: 'StrongPassword!123',
    speciality: 'General physician',
    qualifications: 'MBBS, MD',
    experienceYears: '8',
    consultationFeeMinor: '60000',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    about: 'Outpatient clinician focusing on preventive and primary healthcare.',
    address: JSON.stringify({
      line1: '101 Clinic Road',
      line2: 'Suite 4',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001',
    }),
    ...overrides,
  };
  let chain = req;
  for (const [k, v] of Object.entries(fields)) {
    chain = chain.field(k, v);
  }
  return chain;
}

describe('Admin Doctor Management Integration Suite (MongoMemoryReplSet)', () => {
  let createdDoctorId;
  let createdDoctorToken;
  let createdDoctorInitialHash;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_admin_doctors_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4002',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'admin-doc-test-jwt-secret-key-987654',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5174',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_admin_doc',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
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
    const logger = createLogger(config, sink);

    await connectDatabase(mongoUri, logger);

    await Promise.all([
      User.init(),
      Doctor.init(),
      AvailabilitySlot.init(),
      Appointment.init(),
      Payment.init(),
      Notification.init(),
      AuditEvent.init(),
      IdempotencyKey.init(),
    ]);

    const pwHash = await hashPassword('SeedPass!123');
    adminUser = await User.create({
      name: 'Clinic Admin',
      email: 'admin@clinic.example',
      passwordHash: pwHash,
      role: 'ADMIN',
      active: true,
    });
    patientUser = await User.create({
      name: 'Test Patient',
      email: 'patient@clinic.example',
      passwordHash: pwHash,
      role: 'PATIENT',
      active: true,
    });

    adminToken = signAccessToken({ id: adminUser._id, role: 'ADMIN', tokenVersion: 1 }, config);
    patientToken = signAccessToken({ id: patientUser._id, role: 'PATIENT', tokenVersion: 1 }, config);

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: {
        imageStorage: fakeImageStorage,
        razorpayClient: fakeRazorpayClient,
      },
    });
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. enforces RBAC, image validation, duplicate-email guard, Cloudinary failure cleanup, and creates a loginable doctor', async () => {
    // Unauthenticated -> 401
    expect((await request(app).get('/api/v1/clinic/admin/doctors')).status).toBe(401);

    // Patient -> 403 on list, create, edit, delete
    expect(
      (await request(app).get('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${patientToken}`)).status,
    ).toBe(403);
    expect(
      (
        await attachValidDoctorFields(
          request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${patientToken}`),
        ).attach('image', VALID_PNG, { filename: 'pic.png', contentType: 'image/png' })
      ).status,
    ).toBe(403);

    // Missing image -> 422
    const noImg = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    );
    expect(noImg.status).toBe(422);
    expect(noImg.body.fieldErrors?.image).toBeTruthy();

    // Missing/invalid required fields -> 422
    const badFields = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
      { email: 'not-an-email', password: 'short', consultationFeeMinor: '-10' },
    ).attach('image', VALID_PNG, { filename: 'pic.png', contentType: 'image/png' });
    expect(badFields.status).toBe(422);
    expect(badFields.body.fieldErrors?.email).toBeTruthy();
    expect(badFields.body.fieldErrors?.password).toBeTruthy();

    // Invalid magic bytes (fake .png with plain text) -> 422
    const spoofed = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    ).attach('image', Buffer.from('not really a png'), { filename: 'fake.png', contentType: 'image/png' });
    expect(spoofed.status).toBe(422);
    expect(spoofed.body.fieldErrors?.image).toBeTruthy();

    // Oversized image (> 2 MB) -> 413
    const bigBuf = Buffer.concat([VALID_PNG, Buffer.alloc(2 * 1024 * 1024 + 64)]);
    const tooBig = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    ).attach('image', bigBuf, { filename: 'big.png', contentType: 'image/png' });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.code).toBe('PAYLOAD_TOO_LARGE');

    // Cloudinary failure leaves zero DB doctor documents
    uploadCalls = [];
    shouldFailUpload = true;
    const failUp = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    ).attach('image', VALID_PNG, { filename: 'pic.png', contentType: 'image/png' });
    shouldFailUpload = false;
    expect(failUp.status).toBe(503);
    expect(await Doctor.countDocuments({})).toBe(0);

    // Valid creation -> 201 + materialized UTC slots + redacted audit event
    uploadCalls = [];
    const okRes = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    ).attach('image', VALID_PNG, { filename: 'kavita.png', contentType: 'image/png' });
    expect(okRes.status).toBe(201);
    expect(uploadCalls.length).toBe(1);

    const doc = okRes.body.data.doctor;
    expect(doc.name).toBe('Dr. Kavita Sen');
    expect(doc.email).toBe('dr.kavita@clinic.example');
    expect(doc.consultationFeeMinor).toBe(60000);
    expect(doc.active).toBe(true);
    expect(doc.acceptingBookings).toBe(true);
    expect(doc).not.toHaveProperty('passwordHash');
    expect(doc).not.toHaveProperty('password');
    expect(doc).not.toHaveProperty('tokenVersion');
    expect(doc).not.toHaveProperty('slots_booked');
    expect(okRes.body.data.slotsUpserted).toBeGreaterThan(0);

    createdDoctorId = doc.id;

    // Duplicate email -> 409 without invoking Cloudinary upload again
    uploadCalls = [];
    const dupRes = await attachValidDoctorFields(
      request(app).post('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${adminToken}`),
    ).attach('image', VALID_PNG, { filename: 'dup.png', contentType: 'image/png' });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe('EMAIL_ALREADY_EXISTS');
    expect(uploadCalls.length).toBe(0);

    // Verify stored hash + redacted audit event
    const dbDoc = await Doctor.findById(createdDoctorId).select('+passwordHash +tokenVersion');
    expect(dbDoc.role).toBe('DOCTOR');
    expect(dbDoc.tokenVersion).toBe(1);
    createdDoctorInitialHash = dbDoc.passwordHash;

    const createAudit = await AuditEvent.findOne({
      entityType: 'doctor',
      entityId: dbDoc._id,
      action: 'DOCTOR_CREATED',
    });
    expect(createAudit).toBeTruthy();
    expect(JSON.stringify(createAudit.safeAfter)).not.toContain('dr.kavita@clinic.example');
    expect(JSON.stringify(createAudit.safeAfter)).not.toContain('StrongPassword');

    // Newly created doctor can sign in via /api/v1/auth/doctor/login
    const loginRes = await request(app).post('/api/v1/auth/doctor/login').send({
      email: 'dr.kavita@clinic.example',
      password: 'StrongPassword!123',
    });
    expect(loginRes.status).toBe(200);
    createdDoctorToken = loginRes.body.data.accessToken;

    // Doctor role receives 403 on admin endpoints
    expect(
      (await request(app).get('/api/v1/clinic/admin/doctors').set('Authorization', `Bearer ${createdDoctorToken}`)).status,
    ).toBe(403);
  });

  it('2. lists doctors with search/pagination and hides sensitive fields', async () => {
    const res = await request(app)
      .get('/api/v1/clinic/admin/doctors?page=1&limit=10&q=kavita')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.pagination.total).toBe(1);
    expect(res.body.data.items[0].id).toBe(createdDoctorId);
    expect(res.body.data.items[0]).not.toHaveProperty('passwordHash');
    expect(res.body.data.items[0]).not.toHaveProperty('tokenVersion');
  });

  it('3. edits allow-listed fields + optional replacement image and rejects privileged fields', async () => {
    // Non-admin -> 403
    expect(
      (
        await request(app)
          .patch(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
          .set('Authorization', `Bearer ${createdDoctorToken}`)
          .send({ name: 'Self Edit' })
      ).status,
    ).toBe(403);

    // Unknown ID -> 404
    expect(
      (
        await request(app)
          .patch(`/api/v1/clinic/admin/doctors/${new mongoose.Types.ObjectId()}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: 'Ghost Doctor' })
      ).status,
    ).toBe(404);

    // Privileged fields rejected with 422
    for (const badBody of [
      { role: 'ADMIN' },
      { passwordHash: 'hacked' },
      { tokenVersion: 99 },
      { active: false },
      { acceptingBookings: false },
      { deletedAt: new Date().toISOString() },
    ]) {
      const rej = await request(app)
        .patch(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(badBody);
      expect(rej.status).toBe(422);
    }

    // Valid JSON update
    const jsonPatch = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ consultationFeeMinor: 75000, experienceYears: 10 });
    expect(jsonPatch.status).toBe(200);
    expect(jsonPatch.body.data.doctor.consultationFeeMinor).toBe(75000);
    expect(jsonPatch.body.data.doctor.experienceYears).toBe(10);

    // Valid multipart replacement image destroys previous asset
    destroyedIds = [];
    const oldDoc = await Doctor.findById(createdDoctorId).select('+profileImagePublicId');
    const oldPubId = oldDoc.profileImagePublicId;

    const imgPatch = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('qualifications', 'MBBS, MD, FRCP')
      .attach('image', VALID_JPEG, { filename: 'new.jpg', contentType: 'image/jpeg' });
    expect(imgPatch.status).toBe(200);
    expect(imgPatch.body.data.doctor.qualifications).toBe('MBBS, MD, FRCP');
    expect(imgPatch.body.data.doctor.profileImage).not.toBe(oldDoc.profileImage);
    expect(destroyedIds).toContain(oldPubId);

    // passwordHash unchanged
    const afterDoc = await Doctor.findById(createdDoctorId).select('+passwordHash +tokenVersion');
    expect(afterDoc.passwordHash).toBe(createdDoctorInitialHash);
    expect(afterDoc.tokenVersion).toBe(1);

    const updAudits = await AuditEvent.find({
      entityType: 'doctor',
      entityId: afterDoc._id,
      action: 'DOCTOR_UPDATED',
    });
    expect(updAudits.length).toBe(2);
    expect(updAudits[1].safeAfter.changedFields).toContain('profileImage');
  });

  it('4. soft-deletes doctor transactionally, cancels future visits, queues REFUND_PENDING, revokes JWT, and routes late webhook safely', async () => {
    // Non-admin -> 403
    expect(
      (
        await request(app)
          .delete(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
          .set('Authorization', `Bearer ${createdDoctorToken}`)
          .send({ reason: 'Not allowed' })
      ).status,
    ).toBe(403);

    const doctorObjId = new mongoose.Types.ObjectId(createdDoctorId);
    const futureSlots = await AvailabilitySlot.find({
      doctorId: doctorObjId,
      status: 'AVAILABLE',
      startAt: { $gt: new Date(Date.now() + 24 * 3_600_000) },
    })
      .sort({ startAt: 1 })
      .limit(4);
    expect(futureSlots.length).toBe(4);

    // 1. Future HELD appointment with unpaid CREATED Razorpay order
    const heldRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'softdel-held-0001')
      .send({ doctorId: createdDoctorId, startAt: futureSlots[0].startAt.toISOString() });
    expect(heldRes.status).toBe(201);
    const heldApptId = heldRes.body.data.appointment.id;

    const heldOrderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ appointmentId: heldApptId });
    expect(heldOrderRes.status).toBe(201);
    const heldOrderId = heldOrderRes.body.data.order.id;

    // 2. Future CONFIRMED PAID appointment + CAPTURED payment
    const paidRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'softdel-paid-0001')
      .send({ doctorId: createdDoctorId, startAt: futureSlots[1].startAt.toISOString() });
    expect(paidRes.status).toBe(201);
    const paidApptId = paidRes.body.data.appointment.id;

    const paidOrderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ appointmentId: paidApptId });
    expect(paidOrderRes.status).toBe(201);
    const paidOrderId = paidOrderRes.body.data.order.id;

    const paidWebhook = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: paidOrderId,
      paymentId: 'pay_softdel_confirmed_1',
      amountMinor: 75000,
      currency: 'INR',
      eventId: 'evt_softdel_confirmed_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    expect((await sendSignedWebhook(paidWebhook)).status).toBe(200);

    // 3. Future CONFIRMED unpaid (NOT_REQUIRED) appointment
    const freeSlot = futureSlots[2];
    const freeAppt = await Appointment.create({
      patientId: patientUser._id,
      doctorId: doctorObjId,
      slotId: freeSlot._id,
      startAt: freeSlot.startAt,
      endAt: freeSlot.endAt,
      timezone: freeSlot.timezone,
      status: 'CONFIRMED',
      feeMinor: 0,
      currency: 'INR',
      paymentStatus: 'NOT_REQUIRED',
      activeReservationKey: `${createdDoctorId}:${freeSlot.startAt.toISOString()}`,
      statusVersion: 1,
      snapshots: { patientName: patientUser.name, doctorName: 'Dr. Kavita Sen', doctorSpeciality: 'General physician' },
    });
    await AvailabilitySlot.updateOne({ _id: freeSlot._id }, { $set: { status: 'BOOKED', appointmentId: freeAppt._id } });

    // 4. Historical COMPLETED visit (must be untouched)
    const pastSlotComp = await AvailabilitySlot.create({
      doctorId: doctorObjId,
      startAt: new Date(Date.now() - 48 * 3_600_000),
      endAt: new Date(Date.now() - 47.5 * 3_600_000),
      timezone: 'Asia/Kolkata',
      status: 'BOOKED',
      scheduleVersion: 1,
    });
    const completedAppt = await Appointment.create({
      patientId: patientUser._id,
      doctorId: doctorObjId,
      slotId: pastSlotComp._id,
      startAt: pastSlotComp.startAt,
      endAt: pastSlotComp.endAt,
      timezone: 'Asia/Kolkata',
      status: 'COMPLETED',
      feeMinor: 75000,
      currency: 'INR',
      paymentStatus: 'PAID',
      statusVersion: 2,
    });

    // 5. Past unresolved CONFIRMED visit (must be untouched & counted)
    const pastSlotConf = await AvailabilitySlot.create({
      doctorId: doctorObjId,
      startAt: new Date(Date.now() - 2 * 3_600_000),
      endAt: new Date(Date.now() - 1.5 * 3_600_000),
      timezone: 'Asia/Kolkata',
      status: 'BOOKED',
      scheduleVersion: 1,
    });
    const pastUnresolvedAppt = await Appointment.create({
      patientId: patientUser._id,
      doctorId: doctorObjId,
      slotId: pastSlotConf._id,
      startAt: pastSlotConf.startAt,
      endAt: pastSlotConf.endAt,
      timezone: 'Asia/Kolkata',
      status: 'CONFIRMED',
      feeMinor: 75000,
      currency: 'INR',
      paymentStatus: 'PAID',
      statusVersion: 1,
    });

    // Execute soft delete
    const delRes = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Doctor left clinic' });

    expect(delRes.status).toBe(200);
    expect(delRes.body.data.doctor.active).toBe(false);
    expect(delRes.body.data.doctor.acceptingBookings).toBe(false);
    expect(delRes.body.data.doctor.deletedAt).toBeTruthy();

    const summary = delRes.body.data.summary;
    expect(summary.cancelledHeldCount).toBe(1);
    expect(summary.cancelledConfirmedCount).toBe(2);
    expect(summary.refundPendingCount).toBe(1);
    expect(summary.blockedSlotsCount).toBeGreaterThan(0);
    expect(summary.unresolvedPastConfirmedCount).toBe(1);

    // Existing Doctor JWT immediately returns 401
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${createdDoctorToken}`)).status,
    ).toBe(401);

    // Doctor re-login fails with 401
    expect(
      (
        await request(app)
          .post('/api/v1/auth/doctor/login')
          .send({ email: 'dr.kavita@clinic.example', password: 'StrongPassword!123' })
      ).status,
    ).toBe(401);

    // Hidden from public GET /api/v1/doctors & new booking rejected
    const pubList = await request(app).get('/api/v1/doctors?page=1&limit=50');
    expect(pubList.status).toBe(200);
    expect(pubList.body.data.items.some((d) => d.id === createdDoctorId)).toBe(false);

    const newBook = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'softdel-after-0001')
      .send({ doctorId: createdDoctorId, startAt: futureSlots[3].startAt.toISOString() });
    expect(newBook.status).toBe(404);

    // Admin list hides deleted by default, includes with includeDeleted=true
    const adminDefault = await request(app)
      .get('/api/v1/clinic/admin/doctors')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDefault.body.data.items.some((d) => d.id === createdDoctorId)).toBe(false);

    const adminWithDeleted = await request(app)
      .get('/api/v1/clinic/admin/doctors?includeDeleted=true')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminWithDeleted.body.data.items.some((d) => d.id === createdDoctorId)).toBe(true);

    // Edit on soft-deleted doctor -> 404
    expect(
      (
        await request(app)
          .patch(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: 'Should Fail' })
      ).status,
    ).toBe(404);

    // Historical COMPLETED & past unresolved CONFIRMED preserved untouched
    expect((await Appointment.findById(completedAppt._id)).status).toBe('COMPLETED');
    expect((await Appointment.findById(pastUnresolvedAppt._id)).status).toBe('CONFIRMED');

    // Cancelled future HELD & CONFIRMED have activeReservationKey unset & linked slots BLOCKED
    for (const id of [heldApptId, paidApptId, String(freeAppt._id)]) {
      const raw = await Appointment.collection.findOne({ _id: new mongoose.Types.ObjectId(id) });
      expect(raw.status).toBe('CANCELLED');
      expect(raw.cancellation.cancelledByRole).toBe('ADMIN');
      expect(Object.hasOwn(raw, 'activeReservationKey')).toBe(false);
    }
    expect((await AvailabilitySlot.findById(futureSlots[0]._id)).status).toBe('BLOCKED');
    expect((await AvailabilitySlot.findById(futureSlots[1]._id)).status).toBe('BLOCKED');
    expect((await AvailabilitySlot.findById(freeSlot._id)).status).toBe('BLOCKED');
    expect((await AvailabilitySlot.findById(futureSlots[3]._id)).status).toBe('BLOCKED');

    // Paid future appointment & linked Payment become REFUND_PENDING (never REFUNDED)
    const paidAfter = await Appointment.findById(paidApptId);
    expect(paidAfter.paymentStatus).toBe('REFUND_PENDING');
    const paidPaymentAfter = await Payment.findOne({ providerOrderId: paidOrderId });
    expect(paidPaymentAfter.status).toBe('REFUND_PENDING');

    // Patient Notification rows created without clinical text
    const cancelNotifs = await Notification.find({
      recipientId: patientUser._id,
      type: 'APPOINTMENT_CANCELLED',
    });
    expect(cancelNotifs.length).toBe(3);
    expect(cancelNotifs.some((n) => n.body.toLowerCase().includes('refund'))).toBe(true);

    // Redacted AuditEvent created (no email/password)
    const delAudit = await AuditEvent.findOne({
      entityType: 'doctor',
      entityId: doctorObjId,
      action: 'DOCTOR_SOFT_DELETED',
    });
    expect(delAudit).toBeTruthy();
    expect(delAudit.safeAfter.refundPendingCount).toBe(1);
    expect(JSON.stringify(delAudit.safeAfter)).not.toContain('dr.kavita@clinic.example');

    // Repeated DELETE -> 409 DOCTOR_ALREADY_REMOVED with zero duplicate side effects
    const dupDel = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${createdDoctorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Repeat delete' });
    expect(dupDel.status).toBe(409);
    expect(dupDel.body.code).toBe('DOCTOR_ALREADY_REMOVED');
    expect(
      await AuditEvent.countDocuments({ entityId: doctorObjId, action: 'DOCTOR_SOFT_DELETED' }),
    ).toBe(1);
    expect(
      await Notification.countDocuments({ recipientId: patientUser._id, type: 'APPOINTMENT_CANCELLED' }),
    ).toBe(3);

    // Late Razorpay payment.captured webhook for cancelled HELD appointment routes to REFUND_PENDING
    const lateSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: heldOrderId,
      paymentId: 'pay_softdel_late_held_1',
      amountMinor: 75000,
      currency: 'INR',
      eventId: 'evt_softdel_late_held_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const lateRes = await sendSignedWebhook(lateSigned);
    expect(lateRes.status).toBe(200);
    expect(lateRes.body.data.status).toBe('late_payment_refund_pending');
    expect(lateRes.body.data.appointmentConfirmed).toBe(false);
    expect((await Payment.findOne({ providerOrderId: heldOrderId })).status).toBe('REFUND_PENDING');
    expect((await Appointment.findById(heldApptId)).status).toBe('CANCELLED');
    expect((await AvailabilitySlot.findById(futureSlots[0]._id)).status).toBe('BLOCKED');
  });
});
