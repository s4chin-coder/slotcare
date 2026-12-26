// Responsibility: Verify Admin toggle doctor availability RBAC, validation, idempotency, pause/resume booking guards, and webhook continuity.
// Input/Output: Real Express 5 app + MongoMemoryReplSet (only razorpayClient faked) -> HTTP and DB assertions via Vitest.
// Invariant: Zero internal DB/service mocks; verifies soft-deleted doctors cannot be re-enabled and in-flight holds still confirm.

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
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Payment from '../../models/paymentModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';

const WEBHOOK_SECRET = 'avail_toggle_webhook_secret_12345';

let replSet;
let config;
let app;
let adminToken;
let patientToken;
let doctorToken;
let doctor;
let removedDoctor;
let slots = [];

const fakeRazorpayClient = {
  orders: {
    async create(payload) {
      return {
        id: `order_avail_${Date.now()}`,
        amount: payload.amount,
        currency: payload.currency,
        receipt: payload.receipt,
      };
    },
  },
};

const fakeImageStorage = {
  async upload() {
    return { publicId: 'slotcare/doctors/stub', secureUrl: 'https://res.cloudinary.com/demo/stub.png' };
  },
  async destroy() {
    return { destroyed: true };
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

describe('Admin Doctor Availability Toggle Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_avail_toggle_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4004',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'avail-toggle-jwt-secret-key-123456',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5174',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_avail',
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

    const pwHash = await hashPassword('TogglePass!123');
    const admin = await User.create({
      name: 'Admin Tester',
      email: 'admin.toggle@clinic.example',
      passwordHash: pwHash,
      role: 'ADMIN',
      active: true,
    });
    const patient = await User.create({
      name: 'Patient Tester',
      email: 'patient.toggle@clinic.example',
      passwordHash: pwHash,
      role: 'PATIENT',
      active: true,
    });
    doctor = await Doctor.create({
      name: 'Dr. Ananya Rao',
      email: 'ananya.rao@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'Neurologist',
      qualifications: 'MBBS, DM',
      experienceYears: 10,
      consultationFeeMinor: 80000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: true,
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });
    removedDoctor = await Doctor.create({
      name: 'Dr. Former Staff',
      email: 'former.staff@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      qualifications: 'MBBS',
      experienceYears: 5,
      consultationFeeMinor: 40000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: false,
      acceptingBookings: false,
      scheduleVersion: 1,
      tokenVersion: 2,
      deletedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    adminToken = signAccessToken({ id: admin._id, role: 'ADMIN', tokenVersion: 1 }, config);
    patientToken = signAccessToken({ id: patient._id, role: 'PATIENT', tokenVersion: 1 }, config);
    doctorToken = signAccessToken({ id: doctor._id, role: 'DOCTOR', tokenVersion: 1 }, config);

    const base = new Date(Date.now() + 48 * 3_600_000);
    for (let i = 0; i < 4; i += 1) {
      const startAt = new Date(base.getTime() + i * 3_600_000);
      const endAt = new Date(startAt.getTime() + 30 * 60_000);
      slots.push(
        await AvailabilitySlot.create({
          doctorId: doctor._id,
          startAt,
          endAt,
          timezone: 'Asia/Kolkata',
          status: 'AVAILABLE',
          scheduleVersion: 1,
        }),
      );
    }

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: { razorpayClient: fakeRazorpayClient, imageStorage: fakeImageStorage },
    });
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. enforces RBAC, strict Zod validation, 404, and blocks re-enabling soft-deleted doctors', async () => {
    const url = `/api/v1/clinic/admin/doctors/${doctor._id}/availability`;

    expect((await request(app).patch(url).send({ acceptingBookings: false })).status).toBe(401);
    expect(
      (await request(app).patch(url).set('Authorization', `Bearer ${patientToken}`).send({ acceptingBookings: false })).status,
    ).toBe(403);
    expect(
      (await request(app).patch(url).set('Authorization', `Bearer ${doctorToken}`).send({ acceptingBookings: false })).status,
    ).toBe(403);

    // Invalid ID & payloads -> 422
    expect(
      (
        await request(app)
          .patch('/api/v1/clinic/admin/doctors/not-an-id/availability')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ acceptingBookings: false })
      ).status,
    ).toBe(422);

    for (const badBody of [
      {},
      { acceptingBookings: 'false' },
      { acceptingBookings: false, active: false },
      { acceptingBookings: false, deletedAt: null },
      { acceptingBookings: false, tokenVersion: 99 },
      { acceptingBookings: false, role: 'ADMIN' },
    ]) {
      const r = await request(app)
        .patch(url)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(badBody);
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('VALIDATION_FAILED');
    }

    // Missing doctor -> 404
    expect(
      (
        await request(app)
          .patch(`/api/v1/clinic/admin/doctors/${new mongoose.Types.ObjectId()}/availability`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ acceptingBookings: false })
      ).status,
    ).toBe(404);

    // Soft-deleted doctor -> 409, remains removed
    const rmAttempt = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${removedDoctor._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ acceptingBookings: true });
    expect(rmAttempt.status).toBe(409);
    expect(rmAttempt.body.code).toBe('DOCTOR_ALREADY_REMOVED');

    const rmCheck = await Doctor.findById(removedDoctor._id);
    expect(rmCheck.active).toBe(false);
    expect(rmCheck.acceptingBookings).toBe(false);
    expect(rmCheck.deletedAt).toBeTruthy();
  });

  it('2. pauses bookings without cancelling visits or blocking slots, confirms in-flight hold webhook, stays idempotent, and resumes cleanly', async () => {
    // Seed a future HELD appointment (with Razorpay order) and a future CONFIRMED appointment before pausing
    const holdRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'avail-hold-0001')
      .send({ doctorId: String(doctor._id), startAt: slots[0].startAt.toISOString() });
    expect(holdRes.status).toBe(201);
    const heldApptId = holdRes.body.data.appointment.id;

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ appointmentId: heldApptId });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order.id;

    const confAppt = await Appointment.create({
      patientId: (await User.findOne({ role: 'PATIENT' }))._id,
      doctorId: doctor._id,
      slotId: slots[1]._id,
      startAt: slots[1].startAt,
      endAt: slots[1].endAt,
      timezone: 'Asia/Kolkata',
      status: 'CONFIRMED',
      feeMinor: 80000,
      currency: 'INR',
      paymentStatus: 'PAID',
      activeReservationKey: `${doctor._id}:${slots[1].startAt.toISOString()}`,
      statusVersion: 1,
    });
    await AvailabilitySlot.updateOne({ _id: slots[1]._id }, { $set: { status: 'BOOKED', appointmentId: confAppt._id } });

    // Pause doctor
    const pauseRes = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${doctor._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ acceptingBookings: false });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.changed).toBe(true);
    expect(pauseRes.body.data.doctor.acceptingBookings).toBe(false);
    expect(pauseRes.body.data.doctor).not.toHaveProperty('passwordHash');
    expect(pauseRes.body.data.doctor).not.toHaveProperty('tokenVersion');
    expect(pauseRes.body.data.doctor).not.toHaveProperty('slots_booked');

    // Doctor login still works (active: true, tokenVersion unchanged)
    const docLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ email: 'ananya.rao@clinic.example', password: 'TogglePass!123' });
    expect(docLogin.status).toBe(200);

    // Remaining AVAILABLE slots remain AVAILABLE (not deleted/blocked)
    expect(await AvailabilitySlot.countDocuments({ doctorId: doctor._id, status: 'AVAILABLE' })).toBe(2);
    expect((await Appointment.findById(heldApptId)).status).toBe('HELD');
    expect((await Appointment.findById(confAppt._id)).status).toBe('CONFIRMED');

    // New booking hold returns 409 DOCTOR_NOT_ACCEPTING_BOOKINGS
    const blockedBook = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'avail-blocked-0001')
      .send({ doctorId: String(doctor._id), startAt: slots[2].startAt.toISOString() });
    expect(blockedBook.status).toBe(409);
    expect(blockedBook.body.code).toBe('DOCTOR_NOT_ACCEPTING_BOOKINGS');

    // Reschedule into paused doctor's slot returns 409 DOCTOR_NOT_ACCEPTING_BOOKINGS
    await Appointment.updateOne({ _id: confAppt._id }, { $set: { startAt: new Date(Date.now() + 72 * 3_600_000) } });
    const blockedResched = await request(app)
      .post(`/api/v1/appointments/${confAppt._id}/reschedule`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'avail-resched-blocked-0001')
      .send({ targetStartAt: slots[2].startAt.toISOString() });
    expect(blockedResched.status).toBe(409);
    expect(blockedResched.body.code).toBe('DOCTOR_NOT_ACCEPTING_BOOKINGS');

    // Public directory shows acceptingBookings: false; ?acceptingBookings=true excludes doctor
    const pubAll = await request(app).get('/api/v1/doctors');
    expect(pubAll.status).toBe(200);
    const found = pubAll.body.data.items.find((d) => d.id === String(doctor._id));
    expect(found).toBeTruthy();
    expect(found.acceptingBookings).toBe(false);

    const pubOnlyOpen = await request(app).get('/api/v1/doctors?acceptingBookings=true');
    expect(pubOnlyOpen.status).toBe(200);
    expect(pubOnlyOpen.body.data.items.some((d) => d.id === String(doctor._id))).toBe(false);

    // Pre-existing HELD appointment still confirms cleanly via signed Razorpay webhook
    const wh = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId,
      paymentId: 'pay_avail_inflight_1',
      amountMinor: 80000,
      currency: 'INR',
      eventId: 'evt_avail_inflight_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const whRes = await sendSignedWebhook(wh);
    expect(whRes.status).toBe(200);
    expect(whRes.body.data.appointmentConfirmed).toBe(true);
    expect((await Appointment.findById(heldApptId)).status).toBe('CONFIRMED');
    expect((await Appointment.findById(heldApptId)).paymentStatus).toBe('PAID');

    // Repeat PATCH false -> 200 changed:false, zero duplicate AuditEvent
    const repeatPause = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${doctor._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ acceptingBookings: false });
    expect(repeatPause.status).toBe(200);
    expect(repeatPause.body.data.changed).toBe(false);
    expect(
      await AuditEvent.countDocuments({
        entityType: 'doctor',
        entityId: doctor._id,
        action: 'DOCTOR_AVAILABILITY_UPDATED',
      }),
    ).toBe(1);

    // Resume doctor -> 200 changed:true, redacted AuditEvent count = 2, new hold succeeds
    const resumeRes = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${doctor._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ acceptingBookings: true });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.changed).toBe(true);
    expect(resumeRes.body.data.doctor.acceptingBookings).toBe(true);

    const audits = await AuditEvent.find({
      entityType: 'doctor',
      entityId: doctor._id,
      action: 'DOCTOR_AVAILABILITY_UPDATED',
    });
    expect(audits.length).toBe(2);
    expect(JSON.stringify(audits)).not.toContain('ananya.rao@clinic.example');
    expect(JSON.stringify(audits)).not.toContain('passwordHash');

    const newBookOk = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'avail-resume-ok-0001')
      .send({ doctorId: String(doctor._id), startAt: slots[2].startAt.toISOString() });
    expect(newBookOk.status).toBe(201);
  });
});
