// Responsibility: Verify Core MVP booking, concurrency, idempotency, RBAC, webhooks, notifications, and rescheduling on MongoDB replica set.
// Input/Output: Real Express 5 app + MongoMemoryReplSet (only Razorpay client faked) -> HTTP + DB state assertions via Vitest.
// Invariant: Zero internal DB/service/transaction mocks; all unique/partial indexes are built before tests run.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { seedDemoData } from '../../scripts/seed.js';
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

const WEBHOOK_SECRET = 'integration_test_webhook_secret_key';
const ADMIN_SEED_PW = 'AdminDemoPass!23';
const DEMO_SEED_PW = 'UserDemoPass!23';

let replSet;
let config;
let app;
let orderCounter = 0;
let razorpayOrderCalls = 0;
const fakeRazorpayClient = {
  orders: {
    async create(payload) {
      razorpayOrderCalls += 1;
      orderCounter += 1;
      return {
        id: `order_int_${orderCounter}`,
        amount: payload.amount,
        currency: payload.currency,
        receipt: payload.receipt,
      };
    },
  },
};

let demoDoctor;
let futureSlots = [];
let sharedPasswordHash;

async function createPatientWithToken(indexTag) {
  const email = `race.patient.${indexTag}.${Date.now()}@slotcare.example`;
  const user = await User.create({
    name: `Race Patient ${indexTag}`,
    email,
    passwordHash: sharedPasswordHash,
    role: 'PATIENT',
    active: true,
  });
  const token = signAccessToken(
    { id: user._id, role: 'PATIENT', tokenVersion: 1 },
    config,
  );
  return { user, token };
}

async function sendSignedWebhook(signed) {
  return request(app)
    .post('/api/v1/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signed.headers['x-razorpay-signature'])
    .set('x-razorpay-event-id', signed.headers['x-razorpay-event-id'])
    .send(signed.rawBody.toString('utf8'));
}

describe('Core MVP Booking & Payment Integration Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_integration_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4001',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'integration-test-jwt-secret-key-123456',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_integration',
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

    // Ensure all unique & partial unique indexes exist before any race/re-book test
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

    sharedPasswordHash = await hashPassword('RaceTestPass!123');

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: { razorpayClient: fakeRazorpayClient },
    });
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. seeds idempotently twice and serves safe public doctor discovery', async () => {
    const first = await seedDemoData({
      adminPassword: ADMIN_SEED_PW,
      demoPassword: DEMO_SEED_PW,
    });
    expect(first.usersCreated).toBe(2);
    expect(first.doctorsCreated).toBe(17);
    expect(first.slotsUpserted).toBeGreaterThan(0);

    const second = await seedDemoData({
      adminPassword: ADMIN_SEED_PW,
      demoPassword: DEMO_SEED_PW,
    });
    expect(second.usersCreated).toBe(0);
    expect(second.usersExisting).toBe(2);
    expect(second.doctorsCreated).toBe(0);
    expect(second.doctorsExisting).toBe(17);

    const [adminCount, patientCount, doctorCount] = await Promise.all([
      User.countDocuments({ role: 'ADMIN' }),
      User.countDocuments({ role: 'PATIENT' }),
      Doctor.countDocuments({ role: 'DOCTOR' }),
    ]);
    expect(adminCount).toBe(1);
    expect(patientCount).toBe(1);
    expect(doctorCount).toBe(17);

    demoDoctor = await Doctor.findOne({ email: 'dr.meera.demo@slotcare.example' });
    expect(demoDoctor).toBeTruthy();

    const minStart = new Date(Date.now() + 24 * 3_600_000);
    futureSlots = await AvailabilitySlot.find({
      doctorId: demoDoctor._id,
      status: 'AVAILABLE',
      startAt: { $gt: minStart },
    })
      .sort({ startAt: 1 })
      .limit(20);
    expect(futureSlots.length).toBeGreaterThanOrEqual(8);

    const listRes = await request(app).get('/api/v1/doctors?page=1&limit=20');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items.length).toBe(17);
    expect(listRes.body.data.pagination.total).toBe(17);
    for (const item of listRes.body.data.items) {
      expect(item).not.toHaveProperty('email');
      expect(item).not.toHaveProperty('passwordHash');
      expect(item).not.toHaveProperty('tokenVersion');
      expect(item).not.toHaveProperty('schedule');
      expect(item).not.toHaveProperty('slots_booked');
    }
  }, 60_000);

  it('2. enforces auth and RBAC boundaries with real register/login', async () => {
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Integration Patient',
      email: 'int.patient@slotcare.example',
      password: 'ValidPassword!123',
      role: 'ADMIN',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.account.role).toBe('PATIENT');
    expect(regRes.body.data.account).not.toHaveProperty('passwordHash');
    expect(regRes.body.data.account).not.toHaveProperty('tokenVersion');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'int.patient@slotcare.example',
      password: 'ValidPassword!123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.expiresInSeconds).toBe(900);
    const patientToken = loginRes.body.data.accessToken;

    const docLoginRes = await request(app).post('/api/v1/auth/doctor/login').send({
      email: 'dr.meera.demo@slotcare.example',
      password: DEMO_SEED_PW,
    });
    expect(docLoginRes.status).toBe(200);
    const doctorToken = docLoginRes.body.data.accessToken;

    // Unauthenticated & legacy custom headers rejected
    expect((await request(app).get('/api/v1/appointments/mine')).status).toBe(401);
    for (const legacyHeader of ['token', 'atoken', 'dtoken']) {
      const r = await request(app)
        .get('/api/v1/appointments/mine')
        .set(legacyHeader, patientToken);
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('AUTH_REQUIRED');
    }

    // Cross-role denials
    const schedDeny = await request(app)
      .put('/api/v1/doctors/me/schedule')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ schedule: { weeklyHours: [], leaveRanges: [] } });
    expect(schedDeny.status).toBe(403);

    const docListDeny = await request(app)
      .get('/api/v1/appointments/doctor')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(docListDeny.status).toBe(403);

    const docBookDeny = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${doctorToken}`)
      .set('Idempotency-Key', 'doc-denied-key-01')
      .send({
        doctorId: String(demoDoctor._id),
        startAt: futureSlots[0].startAt.toISOString(),
      });
    expect(docBookDeny.status).toBe(403);
  });

  it('3. allows exactly one winner under a 30-request concurrency race', async () => {
    const raceSlot = futureSlots[0];
    const racers = await Promise.all(
      Array.from({ length: 30 }, (_, idx) => createPatientWithToken(`r30-${idx}`)),
    );

    const responses = await Promise.all(
      racers.map((racer, idx) =>
        request(app)
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${racer.token}`)
          .set('Idempotency-Key', `race30-key-${String(idx).padStart(3, '0')}`)
          .send({
            doctorId: String(demoDoctor._id),
            startAt: raceSlot.startAt.toISOString(),
          }),
      ),
    );

    const winners = responses.filter((res) => res.status === 201);
    const conflicts = responses.filter(
      (res) => res.status === 409 && res.body.code === 'SLOT_UNAVAILABLE',
    );
    const others = responses.filter(
      (res) => !(res.status === 201 || (res.status === 409 && res.body.code === 'SLOT_UNAVAILABLE')),
    );

    expect(others).toEqual([]);
    expect(winners.length).toBe(1);
    expect(conflicts.length).toBe(29);

    const winningId = winners[0].body.data.appointment.id;
    const heldAppts = await Appointment.find({ slotId: raceSlot._id, status: 'HELD' });
    expect(heldAppts.length).toBe(1);
    expect(String(heldAppts[0]._id)).toBe(winningId);

    const dbSlot = await AvailabilitySlot.findById(raceSlot._id);
    expect(dbSlot.status).toBe('HELD');
    expect(String(dbSlot.appointmentId)).toBe(winningId);

    const heldAudits = await AuditEvent.find({
      entityType: 'appointment',
      entityId: new mongoose.Types.ObjectId(winningId),
      action: 'APPOINTMENT_HELD',
    });
    expect(heldAudits.length).toBe(1);
  });

  it('4. cancels a HELD appointment, unsets activeReservationKey, and allows re-booking the same slot', async () => {
    const slot = futureSlots[1];
    const pA = await createPatientWithToken('rebook-a');
    const pB = await createPatientWithToken('rebook-b');

    const bookA = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pA.token}`)
      .set('Idempotency-Key', 'rebook-a-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookA.status).toBe(201);
    const apptAId = bookA.body.data.appointment.id;

    const cancelA = await request(app)
      .post(`/api/v1/appointments/${apptAId}/cancel`)
      .set('Authorization', `Bearer ${pA.token}`)
      .send({ reason: 'Changed mind' });
    expect(cancelA.status).toBe(200);
    expect(cancelA.body.data.appointment.status).toBe('CANCELLED');

    const rawCancelled = await Appointment.collection.findOne({
      _id: new mongoose.Types.ObjectId(apptAId),
    });
    expect(rawCancelled).toBeTruthy();
    expect(Object.hasOwn(rawCancelled, 'activeReservationKey')).toBe(false);

    const releasedSlot = await AvailabilitySlot.findById(slot._id);
    expect(releasedSlot.status).toBe('AVAILABLE');
    expect(releasedSlot.appointmentId).toBeNull();

    const bookB = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pB.token}`)
      .set('Idempotency-Key', 'rebook-b-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookB.status).toBe(201);
    expect(bookB.body.data.appointment.id).not.toBe(apptAId);
  });

  it('5. replays identical idempotency key and rejects mismatched payload reuse', async () => {
    const slot = futureSlots[2];
    const otherSlot = futureSlots[3];
    const p = await createPatientWithToken('idem');

    const first = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'idem-same-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(first.status).toBe(201);
    expect(first.body.data.replayed).toBe(false);

    const replay = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'idem-same-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(replay.status).toBe(201);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.appointment.appointmentId).toBe(first.body.data.appointment.id);

    const count = await Appointment.countDocuments({ patientId: p.user._id, slotId: slot._id });
    expect(count).toBe(1);

    const mismatch = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'idem-same-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: otherSlot.startAt.toISOString() });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('6. enforces cross-patient ownership isolation on detail, cancel, and payment order', async () => {
    const slot = futureSlots[3];
    const pA = await createPatientWithToken('own-a');
    const pB = await createPatientWithToken('own-b');

    const bookA = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pA.token}`)
      .set('Idempotency-Key', 'own-a-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookA.status).toBe(201);
    const apptId = bookA.body.data.appointment.id;

    expect(
      (
        await request(app)
          .get(`/api/v1/appointments/${apptId}`)
          .set('Authorization', `Bearer ${pB.token}`)
      ).status,
    ).toBe(403);

    expect(
      (
        await request(app)
          .post(`/api/v1/appointments/${apptId}/cancel`)
          .set('Authorization', `Bearer ${pB.token}`)
          .send({ reason: 'unauthorized attempt' })
      ).status,
    ).toBe(403);

    expect(
      (
        await request(app)
          .post('/api/v1/payments/orders')
          .set('Authorization', `Bearer ${pB.token}`)
          .send({ appointmentId: apptId })
      ).status,
    ).toBe(403);
  });

  it('7. lazily reclaims an expired HELD slot without running releaseExpiredHolds.js', async () => {
    const slot = futureSlots[4];
    const pA = await createPatientWithToken('lazy-a');
    const pB = await createPatientWithToken('lazy-b');

    const bookA = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pA.token}`)
      .set('Idempotency-Key', 'lazy-a-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookA.status).toBe(201);
    const apptAId = bookA.body.data.appointment.id;

    // Expire hold directly in MongoDB (no cleanup job run)
    await AvailabilitySlot.updateOne(
      { _id: slot._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );

    const bookB = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pB.token}`)
      .set('Idempotency-Key', 'lazy-b-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookB.status).toBe(201);
    const apptBId = bookB.body.data.appointment.id;

    const rawOld = await Appointment.collection.findOne({
      _id: new mongoose.Types.ObjectId(apptAId),
    });
    expect(rawOld.status).toBe('CANCELLED');
    expect(Object.hasOwn(rawOld, 'activeReservationKey')).toBe(false);

    const reclaimAudit = await AuditEvent.findOne({
      entityType: 'appointment',
      entityId: new mongoose.Types.ObjectId(apptAId),
      action: 'HOLD_EXPIRED_RECLAIMED',
    });
    expect(reclaimAudit).toBeTruthy();

    const dbSlot = await AvailabilitySlot.findById(slot._id);
    expect(dbSlot.status).toBe('HELD');
    expect(String(dbSlot.appointmentId)).toBe(apptBId);
  });

  it('8. verifies signed Razorpay webhook, replay safety, late payment guard, and notifications', async () => {
    razorpayOrderCalls = 0;
    const slotConfirm = futureSlots[5];
    const slotLate = futureSlots[6];
    const pA = await createPatientWithToken('pay-a');
    const pB = await createPatientWithToken('pay-b');

    const bookRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pA.token}`)
      .set('Idempotency-Key', 'pay-a-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slotConfirm.startAt.toISOString() });
    expect(bookRes.status).toBe(201);
    const apptId = bookRes.body.data.appointment.id;

    // Order creation & reuse
    const ord1 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${pA.token}`)
      .send({ appointmentId: apptId });
    expect(ord1.status).toBe(201);
    const orderId = ord1.body.data.order.id;

    const ord2 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${pA.token}`)
      .send({ appointmentId: apptId });
    expect(ord2.status).toBe(200);
    expect(ord2.body.data.reused).toBe(true);
    expect(razorpayOrderCalls).toBe(1);

    // Bad signature -> 401
    const goodSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId,
      paymentId: 'pay_int_confirm_1',
      amountMinor: demoDoctor.consultationFeeMinor,
      currency: 'INR',
      eventId: 'evt_int_confirm_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const badSig = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', '0'.repeat(64))
      .set('x-razorpay-event-id', 'evt_int_badsig_1')
      .send(goodSigned.rawBody.toString('utf8'));
    expect(badSig.status).toBe(401);
    expect(badSig.body.code).toBe('INVALID_SIGNATURE');
    expect((await Appointment.findById(apptId)).status).toBe('HELD');

    // Wrong amount -> 409
    const badAmount = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId,
      paymentId: 'pay_int_badamt_1',
      amountMinor: 100,
      currency: 'INR',
      eventId: 'evt_int_badamt_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const badAmtRes = await sendSignedWebhook(badAmount);
    expect(badAmtRes.status).toBe(409);
    expect(badAmtRes.body.code).toBe('PAYMENT_MISMATCH');
    expect((await Appointment.findById(apptId)).status).toBe('HELD');

    // Valid signed capture -> confirmed once
    const whOk = await sendSignedWebhook(goodSigned);
    expect(whOk.status).toBe(200);
    expect(whOk.body.data.status).toBe('confirmed');
    expect(whOk.body.data.appointmentConfirmed).toBe(true);

    expect((await Payment.findOne({ providerOrderId: orderId })).status).toBe('CAPTURED');
    const confirmedAppt = await Appointment.findById(apptId);
    expect(confirmedAppt.status).toBe('CONFIRMED');
    expect(confirmedAppt.paymentStatus).toBe('PAID');
    expect((await AvailabilitySlot.findById(slotConfirm._id)).status).toBe('BOOKED');
    expect(
      await AuditEvent.countDocuments({
        entityId: new mongoose.Types.ObjectId(apptId),
        action: 'APPOINTMENT_CONFIRMED',
      }),
    ).toBe(1);
    expect(
      await Notification.countDocuments({ recipientId: pA.user._id, type: 'APPOINTMENT_CONFIRMED' }),
    ).toBe(1);

    // Replay same eventId -> deduplicated
    const replayWh = await sendSignedWebhook(goodSigned);
    expect(replayWh.status).toBe(200);
    expect(replayWh.body.data.deduplicated).toBe(true);
    expect(
      await AuditEvent.countDocuments({
        entityId: new mongoose.Types.ObjectId(apptId),
        action: 'APPOINTMENT_CONFIRMED',
      }),
    ).toBe(1);
    expect(
      await Notification.countDocuments({ recipientId: pA.user._id, type: 'APPOINTMENT_CONFIRMED' }),
    ).toBe(1);

    // Late payment after hold expiry -> REFUND_PENDING, no confirm, slot untouched
    const lateBook = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${pA.token}`)
      .set('Idempotency-Key', 'pay-late-key-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slotLate.startAt.toISOString() });
    expect(lateBook.status).toBe(201);
    const lateApptId = lateBook.body.data.appointment.id;

    const lateOrd = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${pA.token}`)
      .send({ appointmentId: lateApptId });
    expect(lateOrd.status).toBe(201);
    const lateOrderId = lateOrd.body.data.order.id;

    await AvailabilitySlot.updateOne(
      { _id: slotLate._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );

    const lateSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: lateOrderId,
      paymentId: 'pay_int_late_1',
      amountMinor: demoDoctor.consultationFeeMinor,
      currency: 'INR',
      eventId: 'evt_int_late_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const lateWh = await sendSignedWebhook(lateSigned);
    expect(lateWh.status).toBe(200);
    expect(lateWh.body.data.status).toBe('late_payment_refund_pending');
    expect(lateWh.body.data.appointmentConfirmed).toBe(false);
    expect((await Payment.findOne({ providerOrderId: lateOrderId })).status).toBe('REFUND_PENDING');
    expect((await Appointment.findById(lateApptId)).status).not.toBe('CONFIRMED');
    expect((await AvailabilitySlot.findById(slotLate._id)).status).not.toBe('BOOKED');

    // Notifications list, mark read, and cross-patient denial
    const notifList = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${pA.token}`);
    expect(notifList.status).toBe(200);
    expect(notifList.body.data.unreadCount).toBeGreaterThanOrEqual(1);
    const confirmedNotif = notifList.body.data.items.find(
      (n) => n.type === 'APPOINTMENT_CONFIRMED',
    );
    expect(confirmedNotif).toBeTruthy();

    const otherMark = await request(app)
      .patch(`/api/v1/notifications/${confirmedNotif.id}/read`)
      .set('Authorization', `Bearer ${pB.token}`);
    expect(otherMark.status).toBe(404);

    const readOk = await request(app)
      .patch(`/api/v1/notifications/${confirmedNotif.id}/read`)
      .set('Authorization', `Bearer ${pA.token}`);
    expect(readOk.status).toBe(200);
    expect(readOk.body.data.notification.deliveryStatus).toBe('READ');
  });

  it('9. preserves old slot on failed reschedule, swaps atomically on success, and enforces cancellation window', async () => {
    const startSlot = futureSlots[7];
    const targetSlot = futureSlots[8];
    const occupiedSlot = futureSlots[5]; // already BOOKED in scenario 8
    const p = await createPatientWithToken('resched');

    const bookRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'resched-book-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: startSlot.startAt.toISOString() });
    expect(bookRes.status).toBe(201);
    const apptId = bookRes.body.data.appointment.id;

    const ordRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ appointmentId: apptId });
    expect(ordRes.status).toBe(201);

    const capSigned = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId: ordRes.body.data.order.id,
      paymentId: 'pay_int_resched_1',
      amountMinor: demoDoctor.consultationFeeMinor,
      currency: 'INR',
      eventId: 'evt_int_resched_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    expect((await sendSignedWebhook(capSigned)).status).toBe(200);

    // Reschedule to occupied slot -> 409, old untouched
    const failResched = await request(app)
      .post(`/api/v1/appointments/${apptId}/reschedule`)
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'resched-fail-0001')
      .send({ targetStartAt: occupiedSlot.startAt.toISOString() });
    expect(failResched.status).toBe(409);
    expect(failResched.body.code).toBe('SLOT_UNAVAILABLE');
    const unchanged = await Appointment.findById(apptId);
    expect(String(unchanged.slotId)).toBe(String(startSlot._id));
    expect((await AvailabilitySlot.findById(startSlot._id)).status).toBe('BOOKED');

    // Reschedule to free slot -> 200, swaps reservation key & releases old slot
    const okResched = await request(app)
      .post(`/api/v1/appointments/${apptId}/reschedule`)
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'resched-ok-0001')
      .send({ targetStartAt: targetSlot.startAt.toISOString() });
    expect(okResched.status).toBe(200);
    expect(okResched.body.data.appointment.status).toBe('CONFIRMED');
    expect(okResched.body.data.appointment.paymentStatus).toBe('PAID');

    expect((await AvailabilitySlot.findById(targetSlot._id)).status).toBe('BOOKED');
    expect((await AvailabilitySlot.findById(startSlot._id)).status).toBe('AVAILABLE');

    const rawUpdated = await Appointment.collection.findOne({
      _id: new mongoose.Types.ObjectId(apptId),
    });
    expect(rawUpdated.activeReservationKey).toBe(
      `${demoDoctor._id}:${targetSlot.startAt.toISOString()}`,
    );
    expect(
      await AuditEvent.findOne({
        entityId: new mongoose.Types.ObjectId(apptId),
        action: 'APPOINTMENT_RESCHEDULED',
      }),
    ).toBeTruthy();

    // Cancel inside 120-minute window -> 422 CANCELLATION_WINDOW_PASSED
    await Appointment.updateOne(
      { _id: apptId },
      { $set: { startAt: new Date(Date.now() + 30 * 60_000) } },
    );
    const lateCancel = await request(app)
      .post(`/api/v1/appointments/${apptId}/cancel`)
      .set('Authorization', `Bearer ${p.token}`)
      .send({ reason: 'Too late' });
    expect(lateCancel.status).toBe(422);
    expect(lateCancel.body.code).toBe('CANCELLATION_WINDOW_PASSED');
  });

  it('10. updates patient profile safely via PATCH /api/v1/auth/me and blocks privileged fields', async () => {
    const p = await createPatientWithToken('profile');
    const docLogin = await request(app).post('/api/v1/auth/doctor/login').send({
      email: 'dr.meera.demo@slotcare.example',
      password: DEMO_SEED_PW,
    });
    expect(docLogin.status).toBe(200);
    const docToken = docLogin.body.data.accessToken;

    // Doctor cannot call patient profile PATCH
    const docDeny = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${docToken}`)
      .send({ name: 'Should Fail' });
    expect(docDeny.status).toBe(403);

    // Patient update strips role/email/active/tokenVersion
    const patchRes = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${p.token}`)
      .send({
        name: 'Updated Patient Name',
        phone: '+91 9876543210',
        gender: 'FEMALE',
        dateOfBirth: '1995-04-12',
        address: { line1: '12 MG Road', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
        role: 'ADMIN',
        email: 'hacked@slotcare.example',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.account.name).toBe('Updated Patient Name');
    expect(patchRes.body.data.account.phone).toBe('+91 9876543210');
    expect(patchRes.body.data.account.gender).toBe('FEMALE');
    expect(patchRes.body.data.account.role).toBe('PATIENT');
    expect(patchRes.body.data.account.email).toBe(p.user.email);
    expect(patchRes.body.data.account.address.city).toBe('Bengaluru');

    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    const notFoundRes = await request(app).get('/api/v1/does-not-exist');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('11. logs redacted upstream metadata when Razorpay order creation fails with 502', async () => {
    const logLines = [];
    const capturingStream = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(chunk.toString('utf8'));
        callback();
      },
    });
    const testLogger = createLogger({ ...config, LOG_LEVEL: 'info' }, capturingStream);
    const failingRazorpayClient = {
      orders: {
        async create() {
          const sdkErr = new Error('Authentication failed');
          sdkErr.statusCode = 401;
          sdkErr.error = {
            code: 'BAD_REQUEST_ERROR',
            description: 'Auth failed for rzp_test_SECRETEXAMPLE123 and ops@example.com',
            reason: 'invalid_key',
          };
          throw sdkErr;
        },
      },
    };
    const testApp = createApp({
      config,
      logger: testLogger,
      isDatabaseReady,
      services: { razorpayClient: failingRazorpayClient },
    });

    const slot = futureSlots[9];
    const p = await createPatientWithToken('rzp-fail');

    const bookRes = await request(testApp)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${p.token}`)
      .set('Idempotency-Key', 'rzp-fail-book-0001')
      .send({ doctorId: String(demoDoctor._id), startAt: slot.startAt.toISOString() });
    expect(bookRes.status).toBe(201);
    const apptId = bookRes.body.data.appointment.id;

    const orderRes = await request(testApp)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ appointmentId: apptId });

    expect(orderRes.status).toBe(502);
    expect(orderRes.body.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
    expect(JSON.stringify(orderRes.body)).not.toContain('SECRETEXAMPLE123');
    expect(JSON.stringify(orderRes.body)).not.toContain('ops@example.com');

    const combinedLogs = logLines.join('');
    expect(combinedLogs).toContain('razorpay order creation failed');
    const providerLog = logLines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.msg === 'razorpay order creation failed');

    expect(providerLog).toBeTruthy();
    expect(providerLog.statusCode).toBe(401);
    expect(providerLog.providerCode).toBe('BAD_REQUEST_ERROR');
    expect(providerLog.providerReason).toBe('invalid_key');
    expect(providerLog.providerDescription).toContain('[redacted-key]');
    expect(providerLog.providerDescription).toContain('[redacted-email]');
    expect(providerLog.providerDescription).not.toContain('SECRETEXAMPLE123');
    expect(providerLog.providerDescription).not.toContain('ops@example.com');
  });
});
