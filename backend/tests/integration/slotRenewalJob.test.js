// Responsibility: Verify rolling slot renewal idempotency, insert-only preservation, doctor filtering, isolation, overlap guard, and timers.
// Input/Output: Real MongoMemoryReplSet + Vitest fake timers -> DB state, Pino redaction, and scheduler lifecycle assertions.
// Invariant: Zero internal DB/upsert mocks; verifies createApp() does not start timers and paused doctors stay non-bookable.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { hashPassword, signAccessToken } from '../../services/authService.js';
import {
  DEFAULT_SLOT_RENEWAL_INTERVAL_MS,
  createSlotRenewalRunner,
  renewDoctorSlots,
  startSlotRenewalJob,
} from '../../jobs/slotRenewalJob.js';
import { DEFAULT_HORIZON_DAYS } from '../../constants/appointmentStates.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';

const WEEKLY_HOURS = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
  dayOfWeek,
  startTime: '09:00',
  endTime: '11:00',
  slotDurationMinutes: 60,
  breaks: [],
}));

let replSet;
let config;
let app;
let patientToken;
let docActive;
let docPaused;
let docDeleted;
let docInactive;
let logRecords = [];

const captureLogger = {
  info(obj, msg) {
    logRecords.push({ level: 'info', obj, msg });
  },
  warn(obj, msg) {
    logRecords.push({ level: 'warn', obj, msg });
  },
  error(obj, msg) {
    logRecords.push({ level: 'error', obj, msg });
  },
};

describe('Rolling Slot Renewal Job Integration Suite (MongoMemoryReplSet)', () => {
  const T0 = new Date('2027-01-04T00:00:00.000Z'); // Monday UTC

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_slot_renewal_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4005',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'slot-renewal-jwt-secret-key-123456',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5174',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_renew',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: 'slot_renewal_webhook_secret_12345',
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
    const silentLogger = createLogger(config, sink);

    await connectDatabase(mongoUri, silentLogger);
    await Promise.all([
      User.init(),
      Doctor.init(),
      AvailabilitySlot.init(),
      Appointment.init(),
      AuditEvent.init(),
      IdempotencyKey.init(),
    ]);

    const pwHash = await hashPassword('RenewPass!123');
    const patient = await User.create({
      name: 'Renew Patient',
      email: 'renew.patient@clinic.example',
      passwordHash: pwHash,
      role: 'PATIENT',
      active: true,
    });
    patientToken = signAccessToken({ id: patient._id, role: 'PATIENT', tokenVersion: 1 }, config);

    docActive = await Doctor.create({
      name: 'Dr. Active',
      email: 'active.doc@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      consultationFeeMinor: 50000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: true,
      schedule: { weeklyHours: WEEKLY_HOURS, leaveRanges: [] },
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    docPaused = await Doctor.create({
      name: 'Dr. Paused',
      email: 'paused.doc@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'Dermatologist',
      consultationFeeMinor: 60000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: false,
      schedule: { weeklyHours: WEEKLY_HOURS, leaveRanges: [] },
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    docDeleted = await Doctor.create({
      name: 'Dr. Deleted',
      email: 'deleted.doc@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'Neurologist',
      consultationFeeMinor: 70000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: false,
      acceptingBookings: false,
      schedule: { weeklyHours: WEEKLY_HOURS, leaveRanges: [] },
      scheduleVersion: 1,
      tokenVersion: 2,
      deletedAt: new Date('2027-01-01T00:00:00.000Z'),
    });

    docInactive = await Doctor.create({
      name: 'Dr. Inactive',
      email: 'inactive.doc@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'Pediatricians',
      consultationFeeMinor: 55000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: false,
      acceptingBookings: true,
      schedule: { weeklyHours: WEEKLY_HOURS, leaveRanges: [] },
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    app = createApp({ config, logger: silentLogger, isDatabaseReady });
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. extends active & paused doctors only, skips deleted & inactive, and stays idempotent', async () => {
    logRecords = [];
    const first = await renewDoctorSlots({
      now: T0,
      horizonDays: DEFAULT_HORIZON_DAYS,
      logger: captureLogger,
      trigger: 'startup',
    });

    expect(first.skipped).toBe(false);
    expect(first.doctorsScanned).toBe(2);
    expect(first.doctorsSucceeded).toBe(2);
    expect(first.doctorsFailed).toBe(0);
    expect(first.slotsInserted).toBeGreaterThan(0);

    const activeCount = await AvailabilitySlot.countDocuments({ doctorId: docActive._id });
    const pausedCount = await AvailabilitySlot.countDocuments({ doctorId: docPaused._id });
    expect(activeCount).toBeGreaterThan(0);
    expect(pausedCount).toBe(activeCount);
    expect(await AvailabilitySlot.countDocuments({ doctorId: docDeleted._id })).toBe(0);
    expect(await AvailabilitySlot.countDocuments({ doctorId: docInactive._id })).toBe(0);

    // Zero emails/passwords in Pino logs
    const serializedLogs = JSON.stringify(logRecords);
    expect(serializedLogs).not.toContain('active.doc@clinic.example');
    expect(serializedLogs).not.toContain('passwordHash');

    // Re-run at exact same T0 -> 0 new inserts, counts unchanged
    const second = await renewDoctorSlots({
      now: T0,
      horizonDays: DEFAULT_HORIZON_DAYS,
      logger: captureLogger,
      trigger: 'daily',
    });
    expect(second.slotsInserted).toBe(0);
    expect(await AvailabilitySlot.countDocuments({ doctorId: docActive._id })).toBe(activeCount);
    expect(await AvailabilitySlot.countDocuments({ doctorId: docPaused._id })).toBe(pausedCount);
  });

  it('2. advances +10 days non-destructively without touching BOOKED, HELD, or BLOCKED slots, and keeps paused doctors unbookable', async () => {
    const sampleSlots = await AvailabilitySlot.find({ doctorId: docActive._id })
      .sort({ startAt: 1 })
      .limit(3);
    const [slotBooked, slotHeld, slotBlocked] = sampleSlots;

    const fakeApptId = docActive._id;
    const fakePatientId = docPaused._id;
    const holdExp = new Date(T0.getTime() + 10 * 60_000);

    await AvailabilitySlot.updateOne(
      { _id: slotBooked._id },
      { $set: { status: 'BOOKED', appointmentId: fakeApptId, scheduleVersion: 9 } },
    );
    await AvailabilitySlot.updateOne(
      { _id: slotHeld._id },
      { $set: { status: 'HELD', appointmentId: fakeApptId, heldByPatientId: fakePatientId, holdExpiresAt: holdExp } },
    );
    await AvailabilitySlot.updateOne(
      { _id: slotBlocked._id },
      { $set: { status: 'BLOCKED' } },
    );

    const beforeTotal = await AvailabilitySlot.countDocuments({ doctorId: docActive._id });
    const tPlus10 = new Date(T0.getTime() + 10 * 86_400_000);

    const advance = await renewDoctorSlots({
      now: tPlus10,
      horizonDays: DEFAULT_HORIZON_DAYS,
      logger: captureLogger,
      trigger: 'daily',
    });
    expect(advance.slotsInserted).toBeGreaterThan(0);
    expect(await AvailabilitySlot.countDocuments({ doctorId: docActive._id })).toBeGreaterThan(beforeTotal);

    // Existing BOOKED, HELD, BLOCKED slots remain completely untouched (same _id, status, metadata, scheduleVersion)
    const afterBooked = await AvailabilitySlot.findById(slotBooked._id);
    expect(afterBooked.status).toBe('BOOKED');
    expect(String(afterBooked.appointmentId)).toBe(String(fakeApptId));
    expect(afterBooked.scheduleVersion).toBe(9);

    const afterHeld = await AvailabilitySlot.findById(slotHeld._id);
    expect(afterHeld.status).toBe('HELD');
    expect(String(afterHeld.heldByPatientId)).toBe(String(fakePatientId));
    expect(afterHeld.holdExpiresAt.getTime()).toBe(holdExp.getTime());

    const afterBlocked = await AvailabilitySlot.findById(slotBlocked._id);
    expect(afterBlocked.status).toBe('BLOCKED');

    // Paused doctor still rejects booking holds with 409 DOCTOR_NOT_ACCEPTING_BOOKINGS
    const pausedSlot = await AvailabilitySlot.findOne({
      doctorId: docPaused._id,
      status: 'AVAILABLE',
      startAt: { $gt: new Date(Date.now() + 24 * 3_600_000) },
    });
    expect(pausedSlot).toBeTruthy();

    const bookPaused = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', 'renew-paused-deny-0001')
      .send({ doctorId: String(docPaused._id), startAt: pausedSlot.startAt.toISOString() });
    expect(bookPaused.status).toBe(409);
    expect(bookPaused.body.code).toBe('DOCTOR_NOT_ACCEPTING_BOOKINGS');
  });

  it('3. isolates per-doctor failures so one malformed timezone/schedule never aborts the batch', async () => {
    const badDoc = await Doctor.create({
      name: 'Dr. Bad TZ',
      email: 'bad.tz@clinic.example',
      passwordHash: await hashPassword('BadTzPass!123'),
      role: 'DOCTOR',
      speciality: 'General physician',
      consultationFeeMinor: 50000,
      currency: 'INR',
      timezone: 'Invalid/Nonexistent_Zone',
      active: true,
      acceptingBookings: true,
      schedule: { weeklyHours: WEEKLY_HOURS, leaveRanges: [] },
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    const tPlus20 = new Date(T0.getTime() + 20 * 86_400_000);
    const res = await renewDoctorSlots({
      now: tPlus20,
      horizonDays: DEFAULT_HORIZON_DAYS,
      logger: captureLogger,
      trigger: 'daily',
    });

    expect(res.doctorsScanned).toBe(3);
    expect(res.doctorsFailed).toBe(1);
    expect(res.doctorsSucceeded).toBe(2);
    expect(res.slotsInserted).toBeGreaterThan(0);

    await Doctor.deleteOne({ _id: badDoc._id });
  });

  it('4. enforces single-flight overlap protection on concurrent runOnce calls', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let materializeCalls = 0;

    const runner = createSlotRenewalRunner({
      doctorModel: Doctor,
      materializeFn: async () => {
        materializeCalls += 1;
        await gate;
        return { upsertedCount: 1 };
      },
      logger: captureLogger,
    });

    const p1 = runner.runOnce({ trigger: 'daily', now: T0 });
    await Promise.resolve();
    const p2 = await runner.runOnce({ trigger: 'daily', now: T0 });

    expect(p2.skipped).toBe(true);
    expect(p2.reason).toBe('ALREADY_RUNNING');

    release();
    const r1 = await p1;
    expect(r1.skipped).toBe(false);
    expect(materializeCalls).toBe(2); // only 1 batch ran across the 2 active doctors
  });

  it('5. runs once on startup, repeats every 24 hours, and stops cleanly on stop()', async () => {
    vi.useFakeTimers();
    try {
      const spy = vi.fn(async () => ({ skipped: false, slotsInserted: 0 }));
      const job = startSlotRenewalJob({
        renewFn: spy,
        intervalMs: DEFAULT_SLOT_RENEWAL_INTERVAL_MS,
        runOnStart: true,
        logger: captureLogger,
      });

      expect(spy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(DEFAULT_SLOT_RENEWAL_INTERVAL_MS - 1);
      expect(spy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(spy).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(DEFAULT_SLOT_RENEWAL_INTERVAL_MS);
      expect(spy).toHaveBeenCalledTimes(3);

      job.stop();
      await vi.advanceTimersByTimeAsync(2 * DEFAULT_SLOT_RENEWAL_INTERVAL_MS);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('6. keeps createApp() side-effect-free without registering slot renewal intervals', () => {
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');
    try {
      const sink = new Writable({
        write(_chunk, _enc, cb) {
          cb();
        },
      });
      createApp({
        config,
        logger: createLogger(config, sink),
        isDatabaseReady,
      });
      // rateLimit timers may exist in express-rate-limit, so verify no 24-hour interval is registered
      const dailyCalls = intervalSpy.mock.calls.filter(
        (args) => args[1] === DEFAULT_SLOT_RENEWAL_INTERVAL_MS,
      );
      expect(dailyCalls.length).toBe(0);
    } finally {
      intervalSpy.mockRestore();
    }
  });
});
