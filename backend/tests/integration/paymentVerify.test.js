// Responsibility: Integration tests for server-verified POST /api/v1/payments/razorpay/verify and webhook interoperability.
// Input/Output: MongoMemoryReplSet + Supertest + mocked Razorpay fetchFn -> asserts signatures, server verification, RBAC, and idempotency.
// Invariant: Zero hardcoded real secrets, zero external network calls, and atomic state invariants match webhook path.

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
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Payment from '../../models/paymentModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import { hashPassword, signAccessToken } from '../../services/authService.js';
import { buildSignedWebhookRequest } from '../../scripts/simulateRazorpayWebhook.js';

function createSilentLogger(config) {
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  return createLogger(config, sink);
}

function signCheckout({ orderId, paymentId, keySecret }) {
  return crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
}

function makeMockFetch(responder) {
  return async (url, init) => {
    const { status = 200, body = {} } = await responder(url, init);
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return body;
      },
    };
  };
}

describe('Razorpay Checkout Verify API Integration Suite (MongoMemoryReplSet)', () => {
  const KEY_SECRET = 'verify_test_key_secret_123456';
  const WEBHOOK_SECRET = 'verify_test_webhook_secret_123';
  let replSet;
  let config;
  let app;
  let orderCounter = 0;
  let slotCounter = 0;
  let mockRazorpayResponse = { status: 200, body: {} };
  let doctor;
  let patientA;
  let patientB;
  let adminUser;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_payment_verify_test');
    await mongoose.connect(mongoUri);
    await Promise.all([
      User.syncIndexes(),
      Doctor.syncIndexes(),
      AvailabilitySlot.syncIndexes(),
      Appointment.syncIndexes(),
      Payment.syncIndexes(),
      Notification.syncIndexes(),
      AuditEvent.syncIndexes(),
    ]);

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4010',
      MONGODB_URI: mongoUri,
      JWT_SECRET: crypto.randomBytes(24).toString('hex'),
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_verifyunit',
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      APP_TIMEZONE: 'Asia/Kolkata',
      HOLD_MINUTES: '10',
      CANCELLATION_WINDOW_MINUTES: '120',
      LOG_LEVEL: 'silent',
    });

    const fakeRazorpayClient = {
      orders: {
        create: async ({ amount, currency }) => {
          orderCounter += 1;
          return { id: `order_verify_${orderCounter}`, amount, currency };
        },
      },
    };

    app = createApp({
      config,
      logger: createSilentLogger(config),
      isDatabaseReady: () => mongoose.connection.readyState === 1,
      services: {
        razorpayClient: fakeRazorpayClient,
        paymentFetchFn: makeMockFetch(async () => mockRazorpayResponse),
      },
    });

    const passwordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
    const [pA, pB, adm] = await User.create([
      { name: 'Patient A', email: 'pa.verify@slotcare.example', passwordHash, role: 'PATIENT', active: true },
      { name: 'Patient B', email: 'pb.verify@slotcare.example', passwordHash, role: 'PATIENT', active: true },
      { name: 'Admin V', email: 'admin.verify@slotcare.example', passwordHash, role: 'ADMIN', active: true },
    ]);
    doctor = await Doctor.create({
      name: 'Dr. Verify Test',
      email: 'dr.verify.demo@slotcare.example',
      passwordHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      consultationFeeMinor: 40000,
      currency: 'INR',
      active: true,
      acceptingBookings: true,
      timezone: 'Asia/Kolkata',
    });

    patientA = {
      user: pA,
      token: signAccessToken({ id: pA._id, role: 'PATIENT', tokenVersion: 1 }, config),
    };
    patientB = {
      user: pB,
      token: signAccessToken({ id: pB._id, role: 'PATIENT', tokenVersion: 1 }, config),
    };
    adminUser = {
      user: adm,
      token: signAccessToken({ id: adm._id, role: 'ADMIN', tokenVersion: 1 }, config),
    };
    doctor.token = signAccessToken({ id: doctor._id, role: 'DOCTOR', tokenVersion: 1 }, config);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (replSet) {
      await replSet.stop();
    }
  });

  async function createHeldOrder(patient) {
    slotCounter += 1;
    const startAt = new Date(Date.now() + (slotCounter + 2) * 3_600_000);
    const endAt = new Date(startAt.getTime() + 30 * 60_000);
    const slot = await AvailabilitySlot.create({
      doctorId: doctor._id,
      startAt,
      endAt,
      timezone: 'Asia/Kolkata',
      status: 'AVAILABLE',
      scheduleVersion: 1,
    });

    const bookRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patient.token}`)
      .set('Idempotency-Key', `verify-book-${slotCounter}`)
      .send({ doctorId: String(doctor._id), startAt: startAt.toISOString() });
    expect(bookRes.status).toBe(201);
    const apptId = bookRes.body.data.appointment.id;

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ appointmentId: apptId });
    expect(orderRes.status).toBe(201);

    return {
      slot,
      apptId,
      orderId: orderRes.body.data.order.id,
      amountMinor: orderRes.body.data.order.amountMinor,
      currency: orderRes.body.data.order.currency,
    };
  }

  async function sendWebhook(signed) {
    return request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signed.headers['x-razorpay-signature'])
      .set('x-razorpay-event-id', signed.headers['x-razorpay-event-id'])
      .send(signed.rawBody.toString('utf8'));
  }

  it('1. verifies valid signature + captured Razorpay payment and confirms atomically', async () => {
    const held = await createHeldOrder(patientA);
    const paymentId = 'pay_verify_ok_1';
    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });
    mockRazorpayResponse = {
      status: 200,
      body: { id: paymentId, order_id: held.orderId, amount: held.amountMinor, currency: 'INR', status: 'captured' },
    };

    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('confirmed');
    expect(res.body.data.deduplicated).toBe(false);
    expect(res.body.data.appointmentConfirmed).toBe(true);
    expect(res.body.data.paymentStatus).toBe('PAID');
    expect(res.body.data.appointmentStatus).toBe('CONFIRMED');

    expect((await Payment.findOne({ providerOrderId: held.orderId })).status).toBe('CAPTURED');
    expect((await Appointment.findById(held.apptId)).status).toBe('CONFIRMED');
    expect((await AvailabilitySlot.findById(held.slot._id)).status).toBe('BOOKED');
    expect(
      await Notification.countDocuments({ appointmentId: held.apptId, type: 'APPOINTMENT_CONFIRMED' }),
    ).toBe(1);

    const audit = await AuditEvent.findOne({
      entityId: new mongoose.Types.ObjectId(held.apptId),
      action: 'APPOINTMENT_CONFIRMED',
    }).lean();
    expect(audit?.safeAfter?.verificationSource).toBe('CHECKOUT_VERIFY_API');

    // 2. Replay /verify AND webhook afterwards -> deduplicated, zero duplicate notifications
    const replayRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.deduplicated).toBe(true);

    const whSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: held.orderId,
      paymentId,
      amountMinor: held.amountMinor,
      currency: 'INR',
      eventId: 'evt_after_verify_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const whRes = await sendWebhook(whSigned);
    expect(whRes.status).toBe(200);
    expect(whRes.body.data.deduplicated).toBe(true);

    expect(
      await Notification.countDocuments({ appointmentId: held.apptId, type: 'APPOINTMENT_CONFIRMED' }),
    ).toBe(1);
  });

  it('2. webhook arriving first then /verify returns 200 deduplicated: true', async () => {
    const held = await createHeldOrder(patientA);
    const paymentId = 'pay_verify_whfirst_1';
    const whSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: held.orderId,
      paymentId,
      amountMinor: held.amountMinor,
      currency: 'INR',
      eventId: 'evt_before_verify_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    expect((await sendWebhook(whSigned)).status).toBe(200);

    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });
    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.deduplicated).toBe(true);
    expect(res.body.data.appointmentConfirmed).toBe(true);
    expect(
      await Notification.countDocuments({ appointmentId: held.apptId, type: 'APPOINTMENT_CONFIRMED' }),
    ).toBe(1);
  });

  it('3. rejects invalid signature with 400 and leaves appointment HELD/PENDING', async () => {
    const held = await createHeldOrder(patientA);
    const badSig = 'a'.repeat(64);
    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: 'pay_bad_sig_1',
        razorpay_signature: badSig,
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_PAYMENT_SIGNATURE');
    expect((await Appointment.findById(held.apptId)).status).toBe('HELD');
    expect((await Appointment.findById(held.apptId)).paymentStatus).toBe('PENDING');
  });

  it('4. returns 404 when another patient tries to verify an order they do not own', async () => {
    const held = await createHeldOrder(patientA);
    const paymentId = 'pay_wrong_owner_1';
    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });

    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientB.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(res.status).toBe(404);
    expect((await Appointment.findById(held.apptId)).status).toBe('HELD');
  });

  it('5. returns 409 PAYMENT_VERIFICATION_MISMATCH on amount or order_id mismatch', async () => {
    const held = await createHeldOrder(patientA);
    const paymentId = 'pay_mismatch_1';
    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });

    mockRazorpayResponse = {
      status: 200,
      body: { id: paymentId, order_id: held.orderId, amount: held.amountMinor - 100, currency: 'INR', status: 'captured' },
    };
    const amtRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });
    expect(amtRes.status).toBe(409);
    expect(amtRes.body.code).toBe('PAYMENT_VERIFICATION_MISMATCH');

    mockRazorpayResponse = {
      status: 200,
      body: { id: paymentId, order_id: 'order_different_999', amount: held.amountMinor, currency: 'INR', status: 'captured' },
    };
    const ordRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });
    expect(ordRes.status).toBe(409);
    expect(ordRes.body.code).toBe('PAYMENT_VERIFICATION_MISMATCH');
    expect((await Appointment.findById(held.apptId)).status).toBe('HELD');
  });

  it('6. returns 202 pending_capture when Razorpay status is authorized', async () => {
    const held = await createHeldOrder(patientA);
    const paymentId = 'pay_auth_only_1';
    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });
    mockRazorpayResponse = {
      status: 200,
      body: { id: paymentId, order_id: held.orderId, amount: held.amountMinor, currency: 'INR', status: 'authorized' },
    };

    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(res.status).toBe(202);
    expect(res.body.data.status).toBe('pending_capture');
    expect(res.body.data.appointmentConfirmed).toBe(false);
    expect((await Appointment.findById(held.apptId)).status).toBe('HELD');
    expect((await Appointment.findById(held.apptId)).paymentStatus).toBe('PENDING');
  });

  it('7. routes late capture after hold expiry to REFUND_PENDING (never CONFIRMED)', async () => {
    const held = await createHeldOrder(patientA);
    await AvailabilitySlot.updateOne(
      { _id: held.slot._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );

    const paymentId = 'pay_late_verify_1';
    const signature = signCheckout({ orderId: held.orderId, paymentId, keySecret: KEY_SECRET });
    mockRazorpayResponse = {
      status: 200,
      body: { id: paymentId, order_id: held.orderId, amount: held.amountMinor, currency: 'INR', status: 'captured' },
    };

    const res = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({
        razorpay_order_id: held.orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('late_payment_refund_pending');
    expect(res.body.data.appointmentConfirmed).toBe(false);
    expect((await Payment.findOne({ providerOrderId: held.orderId })).status).toBe('REFUND_PENDING');
    expect((await Appointment.findById(held.apptId)).status).not.toBe('CONFIRMED');
  });

  it('8. enforces PATIENT-only RBAC (403) and strict Zod schema (422)', async () => {
    const validPayload = {
      razorpay_order_id: 'order_rbac_1',
      razorpay_payment_id: 'pay_rbac_1',
      razorpay_signature: 'b'.repeat(64),
    };

    expect(
      (await request(app).post('/api/v1/payments/razorpay/verify').set('Authorization', `Bearer ${doctor.token}`).send(validPayload)).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/v1/payments/razorpay/verify').set('Authorization', `Bearer ${adminUser.token}`).send(validPayload)).status,
    ).toBe(403);

    const extraRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientA.token}`)
      .send({ ...validPayload, status: 'PAID' });
    expect(extraRes.status).toBe(422);
    expect(extraRes.body.code).toBe('VALIDATION_FAILED');
  });
});
