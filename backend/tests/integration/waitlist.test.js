// Responsibility: Verify waitlist joins, timezone boundaries, FIFO atomic offers, expiry at claim time, races, soft delete, and payment webhook.
// Input/Output: Real Express 5 app + MongoMemoryReplSet (only razorpayClient faked) -> HTTP, MongoDB, Notification, and AuditEvent assertions.
// Invariant: Zero internal DB/service/transaction mocks; all partial unique indexes built in beforeAll before running race scenarios.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { createWaitlistService, toDoctorDateKey } from '../../services/waitlistService.js';
import { releaseExpiredHolds } from '../../jobs/releaseExpiredHolds.js';
import { hashPassword, signAccessToken } from '../../services/authService.js';
import { buildSignedWebhookRequest } from '../../scripts/simulateRazorpayWebhook.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Payment from '../../models/paymentModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';
import WaitlistEntry from '../../models/waitlistEntryModel.js';

const WEBHOOK_SECRET = 'waitlist_test_webhook_secret_12345';

let replSet;
let config;
let app;
let logger;
let orderCounter = 0;
let razorpayOrderCalls = 0;

const fakeRazorpayClient = {
  orders: {
    async create(payload) {
      razorpayOrderCalls += 1;
      orderCounter += 1;
      return {
        id: `order_wl_${orderCounter}`,
        amount: payload.amount,
        currency: payload.currency,
        receipt: payload.receipt,
      };
    },
  },
};

let passwordHash;
let adminUser;
let adminToken;
let patients = [];

async function makePatient(tag) {
  const user = await User.create({
    name: `Waitlist Patient ${tag}`,
    email: `wl.${tag}.${Date.now()}@slotcare.example`,
    passwordHash,
    role: 'PATIENT',
    active: true,
  });
  const token = signAccessToken({ id: user._id, role: 'PATIENT', tokenVersion: 1 }, config);
  return { user, token };
}

async function makeDoctor(tag, overrides = {}) {
  const doc = await Doctor.create({
    name: `Dr. Waitlist ${tag}`,
    email: `dr.wl.${tag}.${Date.now()}@slotcare.example`,
    passwordHash,
    role: 'DOCTOR',
    speciality: 'General physician',
    qualifications: 'MBBS, MD',
    experienceYears: 6,
    consultationFeeMinor: 50000,
    currency: 'INR',
    about: 'Synthetic demo doctor for waitlist tests.',
    timezone: 'Asia/Kolkata',
    active: true,
    acceptingBookings: true,
    scheduleVersion: 1,
    tokenVersion: 1,
    deletedAt: null,
    ...overrides,
  });
  const token = signAccessToken({ id: doc._id, role: 'DOCTOR', tokenVersion: 1 }, config);
  return { doctor: doc, token };
}

async function makeSlot(doctorId, startIso, { durationMin = 30, status = 'AVAILABLE', timezone = 'Asia/Kolkata', scheduleVersion = 1, ...extra } = {}) {
  const startAt = new Date(startIso);
  const endAt = new Date(startAt.getTime() + durationMin * 60_000);
  return AvailabilitySlot.create({
    doctorId,
    startAt,
    endAt,
    timezone,
    status,
    scheduleVersion,
    ...extra,
  });
}

async function makeBookedAppointment({ patient, doctor, slot, status = 'CONFIRMED', paymentStatus = 'PAID' }) {
  const appt = await Appointment.create({
    patientId: patient.user._id,
    doctorId: doctor._id,
    slotId: slot._id,
    startAt: slot.startAt,
    endAt: slot.endAt,
    timezone: slot.timezone,
    status,
    feeMinor: doctor.consultationFeeMinor,
    currency: doctor.currency,
    paymentStatus,
    activeReservationKey: `${doctor._id}:${slot.startAt.toISOString()}`,
    statusVersion: 1,
    snapshots: {
      patientName: patient.user.name,
      doctorName: doctor.name,
      doctorSpeciality: doctor.speciality,
    },
  });
  await AvailabilitySlot.updateOne(
    { _id: slot._id },
    {
      $set: {
        status: status === 'HELD' ? 'HELD' : 'BOOKED',
        appointmentId: appt._id,
        heldByPatientId: status === 'HELD' ? patient.user._id : null,
        holdExpiresAt: status === 'HELD' ? new Date(Date.now() + 10 * 60_000) : null,
      },
    },
  );
  return appt;
}

async function sendSignedWebhook(signed) {
  return request(app)
    .post('/api/v1/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signed.headers['x-razorpay-signature'])
    .set('x-razorpay-event-id', signed.headers['x-razorpay-event-id'])
    .send(signed.rawBody.toString('utf8'));
}

function futureDateIso(daysAhead, utcHour = 6, utcMinute = 0) {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(utcHour, utcMinute, 0, 0);
  return d.toISOString();
}

describe('Waitlist & Atomic Offer Engine Integration Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_waitlist_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4006',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'waitlist-test-jwt-secret-key-123456789',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_waitlist',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      APP_TIMEZONE: 'Asia/Kolkata',
      HOLD_MINUTES: '10',
      CANCELLATION_WINDOW_MINUTES: '120',
      WAITLIST_OFFER_TTL_MINUTES: '30',
      LOG_LEVEL: 'silent',
    });

    const sink = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    logger = createLogger(config, sink);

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
      WaitlistEntry.init(),
    ]);

    passwordHash = await hashPassword('WaitlistPass!123');
    adminUser = await User.create({
      name: 'Waitlist Admin',
      email: 'admin.wl@slotcare.example',
      passwordHash,
      role: 'ADMIN',
      active: true,
    });
    adminToken = signAccessToken({ id: adminUser._id, role: 'ADMIN', tokenVersion: 1 }, config);

    patients = await Promise.all([
      makePatient('p1'),
      makePatient('p2'),
      makePatient('p3'),
      makePatient('p4'),
    ]);

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: { razorpayClient: fakeRazorpayClient },
    });
  }, 120_000);

  beforeEach(() => {
    razorpayOrderCalls = 0;
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. enforces RBAC and request validation across all 4 waitlist endpoints', async () => {
    const { doctor, token: docToken } = await makeDoctor('rbac');
    const validEntryId = new mongoose.Types.ObjectId();
    const futureKey = toDoctorDateKey(new Date(Date.now() + 5 * 86_400_000), 'Asia/Kolkata');

    // Unauthenticated -> 401
    expect((await request(app).post('/api/v1/waitlist').send({ doctorId: String(doctor._id), date: futureKey })).status).toBe(401);
    expect((await request(app).get('/api/v1/waitlist/me')).status).toBe(401);
    expect((await request(app).delete(`/api/v1/waitlist/${validEntryId}`)).status).toBe(401);
    expect((await request(app).post(`/api/v1/waitlist/${validEntryId}/claim`).set('Idempotency-Key', 'wl-unauth-key-01')).status).toBe(401);

    // Doctor & Admin -> 403
    for (const nonPatientToken of [docToken, adminToken]) {
      expect((await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${nonPatientToken}`).send({ doctorId: String(doctor._id), date: futureKey })).status).toBe(403);
      expect((await request(app).get('/api/v1/waitlist/me').set('Authorization', `Bearer ${nonPatientToken}`)).status).toBe(403);
      expect((await request(app).delete(`/api/v1/waitlist/${validEntryId}`).set('Authorization', `Bearer ${nonPatientToken}`)).status).toBe(403);
      expect((await request(app).post(`/api/v1/waitlist/${validEntryId}/claim`).set('Authorization', `Bearer ${nonPatientToken}`).set('Idempotency-Key', 'wl-role-key-0001')).status).toBe(403);
    }

    // Past date -> 422
    const pastKey = toDoctorDateKey(new Date(Date.now() - 2 * 86_400_000), 'Asia/Kolkata');
    const pastRes = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ doctorId: String(doctor._id), date: pastKey });
    expect(pastRes.status).toBe(422);
    expect(pastRes.body.fieldErrors?.date?.length).toBeGreaterThan(0);

    // Invalid doctorId -> 422
    const badDocRes = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ doctorId: 'not-an-id', date: futureKey });
    expect(badDocRes.status).toBe(422);

    // Missing Idempotency-Key on claim -> 422
    const noKeyRes = await request(app)
      .post(`/api/v1/waitlist/${validEntryId}/claim`)
      .set('Authorization', `Bearer ${patients[0].token}`);
    expect(noKeyRes.status).toBe(422);
    expect(noKeyRes.body.fieldErrors?.['Idempotency-Key']).toBeTruthy();
  });

  it('2. enforces join guards, duplicate partial unique index, leave+rejoin, and Asia/Kolkata timezone boundary', async () => {
    const { doctor } = await makeDoctor('guards');
    const { doctor: pausedDoc } = await makeDoctor('paused', { acceptingBookings: false });
    const { doctor: deletedDoc } = await makeDoctor('deleted', { active: false, deletedAt: new Date() });

    const targetIso = futureDateIso(6, 6, 0);
    const targetKey = toDoctorDateKey(targetIso, 'Asia/Kolkata');

    // Open slot exists -> 409 SLOTS_AVAILABLE
    const openSlot = await makeSlot(doctor._id, targetIso, { status: 'AVAILABLE' });
    const openRes = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ doctorId: String(doctor._id), date: targetKey });
    expect(openRes.status).toBe(409);
    expect(openRes.body.code).toBe('SLOTS_AVAILABLE');

    // Paused doctor -> 409 DOCTOR_NOT_ACCEPTING_BOOKINGS
    const pausedRes = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ doctorId: String(pausedDoc._id), date: targetKey });
    expect(pausedRes.status).toBe(409);
    expect(pausedRes.body.code).toBe('DOCTOR_NOT_ACCEPTING_BOOKINGS');

    // Unknown & soft-deleted doctors -> 404
    expect((await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[0].token}`).send({ doctorId: String(new mongoose.Types.ObjectId()), date: targetKey })).status).toBe(404);
    expect((await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[0].token}`).send({ doctorId: String(deletedDoc._id), date: targetKey })).status).toBe(404);

    // Book the slot with patients[0] -> already booked date rejected with 409
    await makeBookedAppointment({ patient: patients[0], doctor, slot: openSlot });
    const bookedJoin = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ doctorId: String(doctor._id), date: targetKey });
    expect(bookedJoin.status).toBe(409);
    expect(bookedJoin.body.code).toBe('ALREADY_BOOKED_FOR_DATE');

    // Concurrent duplicate join by patients[1] -> strictly 1 x 201 and 1 x 409
    const [jA, jB] = await Promise.all([
      request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(doctor._id), date: targetKey }),
      request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(doctor._id), date: targetKey }),
    ]);
    const joinStatuses = [jA.status, jB.status].sort((a, b) => a - b);
    expect(joinStatuses).toEqual([201, 409]);
    const entry = (jA.status === 201 ? jA : jB).body.data.waitlistEntry;

    // Leave + rejoin works cleanly
    const leaveRes = await request(app)
      .delete(`/api/v1/waitlist/${entry.id}`)
      .set('Authorization', `Bearer ${patients[1].token}`);
    expect(leaveRes.status).toBe(200);
    expect(leaveRes.body.data.waitlistEntry.status).toBe('LEFT');

    const rejoinRes = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[1].token}`)
      .send({ doctorId: String(doctor._id), date: targetKey });
    expect(rejoinRes.status).toBe(201);

    // Asia/Kolkata boundary test: slot at UTC 19:00 on day D is 00:30 IST on day D+1
    const boundaryDay = new Date(Date.now() + 8 * 86_400_000);
    boundaryDay.setUTCHours(19, 0, 0, 0);
    const utcDayKey = boundaryDay.toISOString().slice(0, 10);
    const istDayKey = toDoctorDateKey(boundaryDay, 'Asia/Kolkata');
    expect(istDayKey).not.toBe(utcDayKey);

    const { doctor: tzDoctor } = await makeDoctor('tzboundary', { timezone: 'Asia/Kolkata' });
    const tzSlot = await makeSlot(tzDoctor._id, boundaryDay.toISOString(), { status: 'AVAILABLE', timezone: 'Asia/Kolkata' });

    // Joining on UTC day sees NO open slot (it belongs to IST next day) -> 201
    const joinUtcDay = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[2].token}`)
      .send({ doctorId: String(tzDoctor._id), date: utcDayKey });
    expect(joinUtcDay.status).toBe(201);

    // Joining on IST day sees the open UTC 19:00 slot -> 409 SLOTS_AVAILABLE
    const joinIstDay = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[2].token}`)
      .send({ doctorId: String(tzDoctor._id), date: istDayKey });
    expect(joinIstDay.status).toBe(409);
    expect(joinIstDay.body.code).toBe('SLOTS_AVAILABLE');

    // Book tzSlot, join IST waitlist, cancel tzSlot -> offered to IST waiter (NOT UTC waiter!)
    const tzAppt = await makeBookedAppointment({ patient: patients[0], doctor: tzDoctor, slot: tzSlot });
    const istJoinOk = await request(app)
      .post('/api/v1/waitlist')
      .set('Authorization', `Bearer ${patients[3].token}`)
      .send({ doctorId: String(tzDoctor._id), date: istDayKey });
    expect(istJoinOk.status).toBe(201);

    const cancelTz = await request(app)
      .post(`/api/v1/appointments/${tzAppt._id}/cancel`)
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ reason: 'Schedule change' });
    expect(cancelTz.status).toBe(200);

    const refreshedSlot = await AvailabilitySlot.findById(tzSlot._id);
    expect(refreshedSlot.status).toBe('OFFERED');
    expect(String(refreshedSlot.offeredToPatientId)).toBe(String(patients[3].user._id));
    expect((await WaitlistEntry.findById(joinUtcDay.body.data.waitlistEntry.id)).status).toBe('WAITING');
  });

  it('3. triggers atomic FIFO offers on cancel, reschedule, and expired hold release (skipping ineligible patient)', async () => {
    const { doctor } = await makeDoctor('triggers');
    const slotA = await makeSlot(doctor._id, futureDateIso(10, 4, 0));
    const slotB = await makeSlot(doctor._id, futureDateIso(10, 5, 0));
    const slotC = await makeSlot(doctor._id, futureDateIso(10, 6, 0));
    const slotAlt = await makeSlot(doctor._id, futureDateIso(11, 4, 0));
    const dateKey = toDoctorDateKey(slotA.startAt, 'Asia/Kolkata');

    // Occupy all slots on day 10
    const apptA = await makeBookedAppointment({ patient: patients[0], doctor, slot: slotA });
    const apptB = await makeBookedAppointment({ patient: patients[0], doctor, slot: slotB });
    const apptC = await makeBookedAppointment({ patient: patients[0], doctor, slot: slotC, status: 'HELD', paymentStatus: 'PENDING' });

    // Join FIFO: patients[1] (will become ineligible via direct booking on slotD), patients[2], patients[3]
    const w1 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;
    const w2 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[2].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;
    const w3 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[3].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;

    // Make patients[1] ineligible by giving them an active CONFIRMED appointment on the same date
    const slotD = await makeSlot(doctor._id, futureDateIso(10, 7, 0));
    await makeBookedAppointment({ patient: patients[1], doctor, slot: slotD });

    // Trigger A: cancellation -> skips patients[1], offers directly to patients[2] (w2)
    const cancelRes = await request(app)
      .post(`/api/v1/appointments/${apptA._id}/cancel`)
      .set('Authorization', `Bearer ${patients[0].token}`)
      .send({ reason: 'Cannot make it' });
    expect(cancelRes.status).toBe(200);

    const dbSlotA = await AvailabilitySlot.findById(slotA._id);
    expect(dbSlotA.status).toBe('OFFERED');
    expect(String(dbSlotA.offeredWaitlistEntryId)).toBe(w2.id);
    expect((await WaitlistEntry.findById(w1.id)).status).toBe('WAITING');

    const notifW2 = await Notification.findOne({ waitlistEntryId: w2.id, type: 'WAITLIST_OFFERED' });
    expect(notifW2).toBeTruthy();
    expect(notifW2.emailDeliveryStatus).toBe('PENDING');
    expect(notifW2.metadata.linkPath).toBe(`/waitlist?offer=${w2.id}`);
    expect(JSON.stringify(notifW2.toJSON())).not.toContain('token');

    // Trigger B: reschedule apptB to slotAlt -> freed slotB offered to patients[3] (w3)
    const reschedRes = await request(app)
      .post(`/api/v1/appointments/${apptB._id}/reschedule`)
      .set('Authorization', `Bearer ${patients[0].token}`)
      .set('Idempotency-Key', 'wl-resched-key-01')
      .send({ targetStartAt: slotAlt.startAt.toISOString() });
    expect(reschedRes.status).toBe(200);

    const dbSlotB = await AvailabilitySlot.findById(slotB._id);
    expect(dbSlotB.status).toBe('OFFERED');
    expect(String(dbSlotB.offeredWaitlistEntryId)).toBe(w3.id);

    // Trigger C: expired hold on slotC via releaseExpiredHolds -> nobody eligible left (w1 booked, w2 & w3 offered) -> AVAILABLE
    await AvailabilitySlot.updateOne(
      { _id: slotC._id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );
    const sweepNoEligible = await releaseExpiredHolds();
    expect(sweepNoEligible.releasedSlots).toBe(1);
    expect((await Appointment.findById(apptC._id)).status).toBe('CANCELLED');
    expect((await AvailabilitySlot.findById(slotC._id)).status).toBe('AVAILABLE');

    // Also verify releaseExpiredHolds offers to a newly waiting eligible patient
    const extraPatient = await makePatient('holdexp');
    const slotE = await makeSlot(doctor._id, futureDateIso(12, 5, 0));
    const dateKey12 = toDoctorDateKey(slotE.startAt, 'Asia/Kolkata');
    const heldApptE = await makeBookedAppointment({ patient: patients[0], doctor, slot: slotE, status: 'HELD', paymentStatus: 'PENDING' });
    const wHold = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${extraPatient.token}`).send({ doctorId: String(doctor._id), date: dateKey12 })).body.data.waitlistEntry;

    await AvailabilitySlot.updateOne({ _id: slotE._id }, { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } });
    const sweepOffered = await releaseExpiredHolds();
    expect(sweepOffered.offeredSlots).toBe(1);
    expect((await Appointment.findById(heldApptE._id)).status).toBe('CANCELLED');
    const dbSlotE = await AvailabilitySlot.findById(slotE._id);
    expect(dbSlotE.status).toBe('OFFERED');
    expect(String(dbSlotE.offeredWaitlistEntryId)).toBe(wHold.id);
  });

  it('4. blocks booking/reschedule into OFFERED slot, prevents cross-patient/concurrent double claims, supports idempotent replay, and cascades leave', async () => {
    const { doctor } = await makeDoctor('races');
    const slot = await makeSlot(doctor._id, futureDateIso(15, 6, 0));
    const altSlot = await makeSlot(doctor._id, futureDateIso(16, 6, 0));
    const dateKey = toDoctorDateKey(slot.startAt, 'Asia/Kolkata');

    const apptOwner = await makeBookedAppointment({ patient: patients[0], doctor, slot });
    const apptOther = await makeBookedAppointment({ patient: patients[3], doctor, slot: altSlot });

    const w1 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;
    const w2 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[2].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;

    // Free slot -> offered to w1 (patients[1])
    await request(app).post(`/api/v1/appointments/${apptOwner._id}/cancel`).set('Authorization', `Bearer ${patients[0].token}`).send({ reason: 'cancel' });
    expect((await AvailabilitySlot.findById(slot._id)).status).toBe('OFFERED');

    // Normal booking targeting OFFERED slot -> 409 SLOT_OFFERED
    const normalBook = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patients[3].token}`)
      .set('Idempotency-Key', 'wl-grab-normal-01')
      .send({ doctorId: String(doctor._id), startAt: slot.startAt.toISOString() });
    expect(normalBook.status).toBe(409);
    expect(normalBook.body.code).toBe('SLOT_OFFERED');

    // Reschedule targeting OFFERED slot -> 409 SLOT_OFFERED
    const reschedInto = await request(app)
      .post(`/api/v1/appointments/${apptOther._id}/reschedule`)
      .set('Authorization', `Bearer ${patients[3].token}`)
      .set('Idempotency-Key', 'wl-grab-resched-01')
      .send({ targetStartAt: slot.startAt.toISOString() });
    expect(reschedInto.status).toBe(409);
    expect(reschedInto.body.code).toBe('SLOT_OFFERED');

    // Cross-patient claim -> 404
    const crossClaim = await request(app)
      .post(`/api/v1/waitlist/${w1.id}/claim`)
      .set('Authorization', `Bearer ${patients[2].token}`)
      .set('Idempotency-Key', 'wl-cross-claim-01');
    expect(crossClaim.status).toBe(404);

    // Leave while OFFERED cascades immediately to w2 (patients[2])
    const leaveOffered = await request(app)
      .delete(`/api/v1/waitlist/${w1.id}`)
      .set('Authorization', `Bearer ${patients[1].token}`);
    expect(leaveOffered.status).toBe(200);
    expect(leaveOffered.body.data.waitlistEntry.status).toBe('LEFT');
    expect((await AvailabilitySlot.findById(slot._id)).status).toBe('OFFERED');
    expect(String((await AvailabilitySlot.findById(slot._id)).offeredWaitlistEntryId)).toBe(w2.id);

    // Two concurrent claim requests with DIFFERENT Idempotency-Keys -> strictly 1 x 201 and 1 x 409
    const [c1, c2] = await Promise.all([
      request(app).post(`/api/v1/waitlist/${w2.id}/claim`).set('Authorization', `Bearer ${patients[2].token}`).set('Idempotency-Key', 'wl-race-claim-a01'),
      request(app).post(`/api/v1/waitlist/${w2.id}/claim`).set('Authorization', `Bearer ${patients[2].token}`).set('Idempotency-Key', 'wl-race-claim-b02'),
    ]);
    const winner = c1.status === 201 ? c1 : c2;
    const loser = c1.status === 201 ? c2 : c1;
    expect(winner.status).toBe(201);
    expect(loser.status).toBe(409);
    expect(await Appointment.countDocuments({ slotId: slot._id, status: 'HELD' })).toBe(1);
    expect(razorpayOrderCalls).toBe(1);

    const winnerKey = c1.status === 201 ? 'wl-race-claim-a01' : 'wl-race-claim-b02';
    const replay = await request(app)
      .post(`/api/v1/waitlist/${w2.id}/claim`)
      .set('Authorization', `Bearer ${patients[2].token}`)
      .set('Idempotency-Key', winnerKey);
    expect(replay.status).toBe(201);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.appointment.appointmentId).toBe(winner.body.data.appointment.id);
    expect(razorpayOrderCalls).toBe(1);

    // Complete claimed offer through real signed Razorpay webhook -> CONFIRMED / PAID
    const orderId = winner.body.data.order.id;
    const signed = buildSignedWebhookRequest({
      event: 'payment.captured',
      orderId,
      paymentId: 'pay_wl_claim_confirm_1',
      amountMinor: doctor.consultationFeeMinor,
      currency: 'INR',
      eventId: 'evt_wl_claim_confirm_1',
      webhookSecret: WEBHOOK_SECRET,
    });
    const whRes = await sendSignedWebhook(signed);
    expect(whRes.status).toBe(200);
    expect(whRes.body.data.appointmentConfirmed).toBe(true);
    const confirmed = await Appointment.findById(winner.body.data.appointment.id);
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.paymentStatus).toBe('PAID');
    expect((await AvailabilitySlot.findById(slot._id)).status).toBe('BOOKED');
  });

  it('5. enforces offer expiry at claim time, advances FIFO, caps offerExpiresAt at slot.startAt, and stays idempotent on sweeps', async () => {
    const { doctor } = await makeDoctor('expiry');
    // Slot only 12 minutes ahead (< 30 min TTL) -> offerExpiresAt must cap at slot.startAt
    const soonStart = new Date(Date.now() + 12 * 60_000);
    const slotSoon = await makeSlot(doctor._id, soonStart.toISOString());
    const dateKey = toDoctorDateKey(slotSoon.startAt, 'Asia/Kolkata');

    const apptSoon = await makeBookedAppointment({ patient: patients[0], doctor, slot: slotSoon, status: 'HELD', paymentStatus: 'PENDING' });
    const w1 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;
    const w2 = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[2].token}`).send({ doctorId: String(doctor._id), date: dateKey })).body.data.waitlistEntry;

    await request(app).post(`/api/v1/appointments/${apptSoon._id}/cancel`).set('Authorization', `Bearer ${patients[0].token}`).send({ reason: 'cancel soon' });
    const offered1 = await WaitlistEntry.findById(w1.id);
    expect(offered1.status).toBe('OFFERED');
    expect(offered1.offerExpiresAt.getTime()).toBeLessThanOrEqual(slotSoon.startAt.getTime());

    // Backdate offerExpiresAt into the past -> claiming w1 commits advancement to w2 and returns 409 WAITLIST_OFFER_EXPIRED
    const expiredAt = new Date(Date.now() - 60_000);
    await WaitlistEntry.updateOne({ _id: w1.id }, { $set: { offerExpiresAt: expiredAt } });
    await AvailabilitySlot.updateOne({ _id: slotSoon._id }, { $set: { offerExpiresAt: expiredAt } });

    const expiredClaim = await request(app)
      .post(`/api/v1/waitlist/${w1.id}/claim`)
      .set('Authorization', `Bearer ${patients[1].token}`)
      .set('Idempotency-Key', 'wl-expired-claim-01');
    expect(expiredClaim.status).toBe(409);
    expect(expiredClaim.body.code).toBe('WAITLIST_OFFER_EXPIRED');

    expect((await WaitlistEntry.findById(w1.id)).status).toBe('EXPIRED');
    const offered2 = await WaitlistEntry.findById(w2.id);
    expect(offered2.status).toBe('OFFERED');
    expect(await Notification.countDocuments({ waitlistEntryId: w2.id, type: 'WAITLIST_OFFERED' })).toBe(1);

    // Repeated sweep before w2 expires -> idempotent (0 new expirations/notifications)
    const svc = createWaitlistService({ defaultOfferTtlMinutes: 30 });
    const noopSweep = await svc.expireAndAdvanceWaitlistOffers({ doctorId: doctor._id });
    expect(noopSweep.expiredCount).toBe(0);
    expect(await Notification.countDocuments({ type: 'WAITLIST_OFFERED', waitlistEntryId: w2.id })).toBe(1);

    // Expire w2 with nobody else waiting -> slot returns to AVAILABLE
    await WaitlistEntry.updateOne({ _id: w2.id }, { $set: { offerExpiresAt: expiredAt } });
    await AvailabilitySlot.updateOne({ _id: slotSoon._id }, { $set: { offerExpiresAt: expiredAt } });

    const finalSweep = await svc.expireAndAdvanceWaitlistOffers({ doctorId: doctor._id });
    expect(finalSweep.expiredCount).toBe(1);
    expect(finalSweep.returnedAvailableCount).toBe(1);
    expect((await WaitlistEntry.findById(w2.id)).status).toBe('EXPIRED');
    expect((await AvailabilitySlot.findById(slotSoon._id)).status).toBe('AVAILABLE');
  });

  it('6. returns freed slots on paused doctor to AVAILABLE and cancels waitlist entries cleanly on soft delete', async () => {
    // Paused doctor case
    const { doctor: pauseDoc } = await makeDoctor('pausefree');
    const pSlot = await makeSlot(pauseDoc._id, futureDateIso(18, 6, 0));
    const pDateKey = toDoctorDateKey(pSlot.startAt, 'Asia/Kolkata');
    const pAppt = await makeBookedAppointment({ patient: patients[0], doctor: pauseDoc, slot: pSlot });
    const wPause = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(pauseDoc._id), date: pDateKey })).body.data.waitlistEntry;

    // Pause doctor via Task 3 endpoint
    const pauseRes = await request(app)
      .patch(`/api/v1/clinic/admin/doctors/${pauseDoc._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ acceptingBookings: false });
    expect(pauseRes.status).toBe(200);

    // Cancel appointment on paused doctor -> slot returns to AVAILABLE, zero offers created
    await request(app).post(`/api/v1/appointments/${pAppt._id}/cancel`).set('Authorization', `Bearer ${patients[0].token}`).send({ reason: 'cancel paused' });
    expect((await AvailabilitySlot.findById(pSlot._id)).status).toBe('AVAILABLE');
    expect((await WaitlistEntry.findById(wPause.id)).status).toBe('WAITING');

    // Soft-delete doctor case: future OFFERED slot -> BLOCKED; WAITING & OFFERED entries -> CANCELLED_DOCTOR_REMOVED
    const { doctor: delDoc } = await makeDoctor('softdel');
    const dSlot1 = await makeSlot(delDoc._id, futureDateIso(19, 5, 0));
    const dSlot2 = await makeSlot(delDoc._id, futureDateIso(19, 6, 0));
    const dKey = toDoctorDateKey(dSlot1.startAt, 'Asia/Kolkata');

    const dAppt1 = await makeBookedAppointment({ patient: patients[0], doctor: delDoc, slot: dSlot1 });
    await makeBookedAppointment({ patient: patients[0], doctor: delDoc, slot: dSlot2 });

    const wOffer = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[1].token}`).send({ doctorId: String(delDoc._id), date: dKey })).body.data.waitlistEntry;
    const wWait = (await request(app).post('/api/v1/waitlist').set('Authorization', `Bearer ${patients[2].token}`).send({ doctorId: String(delDoc._id), date: dKey })).body.data.waitlistEntry;

    // Cancel dAppt1 so dSlot1 is OFFERED to wOffer while wWait stays WAITING
    await request(app).post(`/api/v1/appointments/${dAppt1._id}/cancel`).set('Authorization', `Bearer ${patients[0].token}`).send({ reason: 'cancel before del' });
    expect((await AvailabilitySlot.findById(dSlot1._id)).status).toBe('OFFERED');

    const delRes = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${delDoc._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Leaving clinic' });
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.summary.cancelledWaitlistCount).toBe(2);

    expect((await AvailabilitySlot.findById(dSlot1._id)).status).toBe('BLOCKED');
    expect((await AvailabilitySlot.findById(dSlot2._id)).status).toBe('BLOCKED');
    expect((await WaitlistEntry.findById(wOffer.id)).status).toBe('CANCELLED_DOCTOR_REMOVED');
    expect((await WaitlistEntry.findById(wWait.id)).status).toBe('CANCELLED_DOCTOR_REMOVED');

    // listMyWaitlist returns safe DTOs with doctor.removed flag
    const myList = await request(app)
      .get('/api/v1/waitlist/me')
      .set('Authorization', `Bearer ${patients[1].token}`);
    expect(myList.status).toBe(200);
    const removedEntry = myList.body.data.items.find((item) => item.id === wOffer.id);
    expect(removedEntry.status).toBe('CANCELLED_DOCTOR_REMOVED');
    expect(removedEntry.doctor.removed).toBe(true);
  });
});
