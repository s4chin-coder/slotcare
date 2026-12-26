// Responsibility: Verify waitlist email outbox dispatching, dedupe, escaping, retries, stale recovery, and catch-up job orchestration.
// Input/Output: Real MongoMemoryReplSet + fake emailSender + Vitest fake timers -> DB state, email payload, and Pino log assertions.
// Invariant: Zero real SMTP calls, zero internal DB mocks, and createApp() registers zero waitlist sweep intervals.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { hashPassword } from '../../services/authService.js';
import { createWaitlistService, toDoctorDateKey } from '../../services/waitlistService.js';
import { createAppointmentService } from '../../services/appointmentService.js';
import { dispatchPendingWaitlistEmails } from '../../services/waitlistEmailDispatcher.js';
import {
  DEFAULT_WAITLIST_SWEEP_INTERVAL_MS,
  createWaitlistJobRunner,
  startWaitlistJob,
} from '../../jobs/waitlistJob.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';
import WaitlistEntry from '../../models/waitlistEntryModel.js';

let replSet;
let config;
let passwordHash;
let waitlistService;
let appointmentService;
let logRecords = [];

const captureLogger = {
  debug(obj, msg) {
    logRecords.push({ level: 'debug', obj, msg });
  },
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

async function makePatient(tag) {
  return User.create({
    name: `Email Patient ${tag}`,
    email: `mail.${tag}.${Date.now()}@clinic.example`,
    passwordHash,
    role: 'PATIENT',
    active: true,
  });
}

async function makeDoctor(tag, overrides = {}) {
  return Doctor.create({
    name: `Dr. Mail ${tag}`,
    email: `dr.mail.${tag}.${Date.now()}@clinic.example`,
    passwordHash,
    role: 'DOCTOR',
    speciality: 'General physician',
    qualifications: 'MBBS',
    experienceYears: 5,
    consultationFeeMinor: 50000,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    active: true,
    acceptingBookings: true,
    scheduleVersion: 1,
    tokenVersion: 1,
    deletedAt: null,
    ...overrides,
  });
}

async function makeSlot(doctorId, startAt) {
  const s = new Date(startAt);
  return AvailabilitySlot.create({
    doctorId,
    startAt: s,
    endAt: new Date(s.getTime() + 30 * 60_000),
    timezone: 'Asia/Kolkata',
    status: 'AVAILABLE',
    scheduleVersion: 1,
  });
}

async function makeAppointment({ patient, doctor, slot, status = 'CONFIRMED', paymentStatus = 'PAID', holdExpiresAt = null }) {
  const appt = await Appointment.create({
    patientId: patient._id,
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
    snapshots: { patientName: patient.name, doctorName: doctor.name, doctorSpeciality: doctor.speciality },
  });
  await AvailabilitySlot.updateOne(
    { _id: slot._id },
    {
      $set: {
        status: status === 'HELD' ? 'HELD' : 'BOOKED',
        appointmentId: appt._id,
        heldByPatientId: status === 'HELD' ? patient._id : null,
        holdExpiresAt: status === 'HELD' ? holdExpiresAt ?? new Date(Date.now() + 600_000) : null,
      },
    },
  );
  return appt;
}

async function createOfferedNotification({ patient, doctor, startAt, now = new Date() }) {
  const slot = await makeSlot(doctor._id, startAt);
  const dateKey = toDoctorDateKey(slot.startAt, doctor.timezone);
  const holder = await makePatient(`holder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const appt = await makeAppointment({ patient: holder, doctor, slot });
  const entry = await waitlistService.joinWaitlist({
    patientId: patient._id,
    doctorId: doctor._id,
    dateKey,
    now,
    requestId: 'req-wl-email-join',
  });
  await appointmentService.cancelAppointment({
    actorId: holder._id,
    actorRole: 'PATIENT',
    appointmentId: appt._id,
    reason: 'free slot for email test',
    requestId: 'req-wl-email-cancel',
  });
  const notif = await Notification.findOne({ waitlistEntryId: entry.id, type: 'WAITLIST_OFFERED' });
  return { slot, entry, notif };
}

describe('Waitlist Email Dispatcher & Background Job Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_waitlist_email_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4007',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'waitlist-email-jwt-secret-key-123456789',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_wlemail',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: 'waitlist_email_webhook_secret_12345',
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
    const silentLogger = createLogger(config, sink);

    await connectDatabase(mongoUri, silentLogger);
    await Promise.all([
      User.init(),
      Doctor.init(),
      AvailabilitySlot.init(),
      Appointment.init(),
      Notification.init(),
      AuditEvent.init(),
      IdempotencyKey.init(),
      WaitlistEntry.init(),
    ]);

    passwordHash = await hashPassword('EmailTestPass!123');
    waitlistService = createWaitlistService({ defaultOfferTtlMinutes: 30 });
    appointmentService = createAppointmentService({ waitlistService });
  }, 120_000);

  beforeEach(async () => {
    logRecords = [];
    await Promise.all([
      Notification.deleteMany({}),
      WaitlistEntry.deleteMany({}),
      Appointment.deleteMany({}),
      AvailabilitySlot.deleteMany({}),
      AuditEvent.deleteMany({}),
      IdempotencyKey.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. skips safely without claiming or incrementing attempts when SMTP is disabled', async () => {
    const patient = await makePatient('disabled');
    const doctor = await makeDoctor('disabled');
    const { notif } = await createOfferedNotification({
      patient,
      doctor,
      startAt: new Date(Date.now() + 5 * 86_400_000),
    });

    const res = await dispatchPendingWaitlistEmails({
      emailSender: { enabled: false, async send() { throw new Error('must not call'); } },
      logger: captureLogger,
    });

    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('EMAIL_TRANSPORT_DISABLED');

    const dbNotif = await Notification.findById(notif._id);
    expect(dbNotif.emailDeliveryStatus).toBe('PENDING');
    expect(dbNotif.emailAttempts).toBe(0);
  });

  it('2. sends escaped, CRLF-safe email once with safe /waitlist?offer= URL and zero token leaks', async () => {
    const patient = await makePatient('happy');
    const doctor = await makeDoctor('xss', {
      name: 'Dr. <script>alert(1)</script>\r\nInjected',
      speciality: 'General <b>physician</b>',
    });
    const { entry, notif } = await createOfferedNotification({
      patient,
      doctor,
      startAt: new Date(Date.now() + 6 * 86_400_000),
    });

    const sent = [];
    const fakeSender = {
      enabled: true,
      from: 'noreply@clinic.example',
      async send(msg) {
        sent.push(msg);
        return { accepted: true, messageId: msg.messageId };
      },
    };

    const res1 = await dispatchPendingWaitlistEmails({
      emailSender: fakeSender,
      frontendBaseUrl: 'https://clinic.example/',
      logger: captureLogger,
    });
    expect(res1.sent).toBe(1);
    expect(sent.length).toBe(1);

    const mail = sent[0];
    expect(mail.to).toBe(patient.email);
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).toContain(`https://clinic.example/waitlist?offer=${entry.id}`);
    expect(mail.text).toContain(`https://clinic.example/waitlist?offer=${entry.id}`);
    expect(mail.messageId).toMatch(/^<waitlist-[0-9a-f]{32}@clinic\.example>$/);
    expect(mail.html.toLowerCase()).not.toContain('bearer');

    const dbNotif = await Notification.findById(notif._id);
    expect(dbNotif.emailDeliveryStatus).toBe('SENT');
    expect(dbNotif.emailSentAt).toBeTruthy();

    // Logs must never contain recipient email
    expect(JSON.stringify(logRecords)).not.toContain(patient.email);

    // Second dispatch sends 0 duplicates
    const res2 = await dispatchPendingWaitlistEmails({ emailSender: fakeSender, logger: captureLogger });
    expect(res2.sent).toBe(0);
    expect(res2.claimed).toBe(0);
    expect(sent.length).toBe(1);
  });

  it('3. prevents duplicate sends under concurrent dispatcher calls', async () => {
    const patient = await makePatient('race');
    const doctor = await makeDoctor('race');
    await createOfferedNotification({
      patient,
      doctor,
      startAt: new Date(Date.now() + 7 * 86_400_000),
    });

    let sendCalls = 0;
    const fakeSender = {
      enabled: true,
      from: 'noreply@clinic.example',
      async send() {
        sendCalls += 1;
        await new Promise((r) => setTimeout(r, 40));
        return { accepted: true };
      },
    };

    const [r1, r2] = await Promise.allSettled([
      dispatchPendingWaitlistEmails({ emailSender: fakeSender, logger: captureLogger }),
      dispatchPendingWaitlistEmails({ emailSender: fakeSender, logger: captureLogger }),
    ]);

    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('fulfilled');
    expect(sendCalls).toBe(1);
    expect(r1.value.sent + r2.value.sent).toBe(1);
  });

  it('4. retries with exponential backoff, redacts errors, and marks terminal FAILED at maxAttempts', async () => {
    const pRetry = await makePatient('retry');
    const pFail = await makePatient('failmax');
    const doc = await makeDoctor('retry');

    const { notif: retryNotif } = await createOfferedNotification({
      patient: pRetry,
      doctor: doc,
      startAt: new Date(Date.now() + 8 * 86_400_000),
    });
    const t0 = new Date();

    let attempts = 0;
    const flakySender = {
      enabled: true,
      from: 'noreply@clinic.example',
      async send() {
        attempts += 1;
        if (attempts === 1) {
          throw new Error(`AUTH failed for ${pRetry.email} secretPass123`);
        }
        return { accepted: true };
      },
    };

    const first = await dispatchPendingWaitlistEmails({
      now: t0,
      emailSender: flakySender,
      maxAttempts: 3,
      retryBaseSeconds: 60,
      logger: captureLogger,
    });
    expect(first.retried).toBe(1);
    const afterFail = await Notification.findById(retryNotif._id);
    expect(afterFail.emailDeliveryStatus).toBe('PENDING');
    expect(afterFail.emailAttempts).toBe(1);
    expect(afterFail.emailNextAttemptAt.getTime()).toBe(t0.getTime() + 60_000);
    expect(afterFail.emailLastError).not.toContain(pRetry.email);
    expect(afterFail.emailLastError).not.toContain('secretPass123');

    // Too early -> 0 sends
    const tooEarly = await dispatchPendingWaitlistEmails({
      now: new Date(t0.getTime() + 30_000),
      emailSender: flakySender,
      maxAttempts: 3,
      retryBaseSeconds: 60,
      logger: captureLogger,
    });
    expect(tooEarly.claimed).toBe(0);
    expect(attempts).toBe(1);

    // Past backoff -> succeeds
    const retryOk = await dispatchPendingWaitlistEmails({
      now: new Date(t0.getTime() + 61_000),
      emailSender: flakySender,
      maxAttempts: 3,
      retryBaseSeconds: 60,
      logger: captureLogger,
    });
    expect(retryOk.sent).toBe(1);
    expect(attempts).toBe(2);
    expect((await Notification.findById(retryNotif._id)).emailDeliveryStatus).toBe('SENT');

    // Separate row hitting maxAttempts: 2 -> terminal FAILED
    const { notif: maxNotif } = await createOfferedNotification({
      patient: pFail,
      doctor: doc,
      startAt: new Date(Date.now() + 9 * 86_400_000),
    });
    const tMax = new Date(Date.now() + 1_000);
    let maxCalls = 0;
    const alwaysFail = {
      enabled: true,
      from: 'noreply@clinic.example',
      async send() {
        maxCalls += 1;
        const e = new Error('temporary network timeout');
        e.code = 'ETIMEDOUT';
        throw e;
      },
    };

    await dispatchPendingWaitlistEmails({ now: tMax, emailSender: alwaysFail, maxAttempts: 2, retryBaseSeconds: 10 });
    await dispatchPendingWaitlistEmails({ now: new Date(tMax.getTime() + 15_000), emailSender: alwaysFail, maxAttempts: 2, retryBaseSeconds: 10 });
    const term = await Notification.findById(maxNotif._id);
    expect(term.emailDeliveryStatus).toBe('FAILED');
    expect(term.emailAttempts).toBe(2);
    expect(maxCalls).toBe(2);

    // Third run past backoff sends 0 times
    const afterTerm = await dispatchPendingWaitlistEmails({ now: new Date(tMax.getTime() + 600_000), emailSender: alwaysFail, maxAttempts: 2, retryBaseSeconds: 10 });
    expect(afterTerm.claimed).toBe(0);
    expect(maxCalls).toBe(2);
  });

  it('5. marks stale offers (claimed, left, expired) as SKIPPED without emailing', async () => {
    const doc = await makeDoctor('stale');
    const p1 = await makePatient('s1');
    const p2 = await makePatient('s2');
    const p3 = await makePatient('s3');

    const a = await createOfferedNotification({ patient: p1, doctor: doc, startAt: new Date(Date.now() + 10 * 86_400_000) });
    const b = await createOfferedNotification({ patient: p2, doctor: doc, startAt: new Date(Date.now() + 11 * 86_400_000) });
    const c = await createOfferedNotification({ patient: p3, doctor: doc, startAt: new Date(Date.now() + 12 * 86_400_000) });

    // (a) claimed
    await waitlistService.claimWaitlistOffer({ patientId: p1._id, entryId: a.entry.id, idempotencyKey: 'wl-stale-claim-01', requestId: 'r1' });
    // (b) left
    await waitlistService.leaveWaitlist({ patientId: p2._id, entryId: b.entry.id, requestId: 'r2' });
    // (c) expired
    await WaitlistEntry.updateOne({ _id: c.entry.id }, { $set: { offerExpiresAt: new Date(Date.now() - 60_000) } });

    let sendCalls = 0;
    const res = await dispatchPendingWaitlistEmails({
      emailSender: { enabled: true, from: 'noreply@clinic.example', async send() { sendCalls += 1; return { accepted: true }; } },
      logger: captureLogger,
    });
    expect(sendCalls).toBe(0);
    expect(res.skippedStale).toBe(3);

    expect((await Notification.findById(a.notif._id)).emailDeliveryStatus).toBe('SKIPPED');
    expect((await Notification.findById(b.notif._id)).emailDeliveryStatus).toBe('SKIPPED');
    expect((await Notification.findById(c.notif._id)).emailDeliveryStatus).toBe('SKIPPED');
  });

  it('6. recovers expired SENDING leases and fails exhausted stuck leases cleanly', async () => {
    const doc = await makeDoctor('lease');
    const p1 = await makePatient('l1');
    const p2 = await makePatient('l2');

    const { notif: recoverable } = await createOfferedNotification({ patient: p1, doctor: doc, startAt: new Date(Date.now() + 13 * 86_400_000) });
    const { notif: exhausted } = await createOfferedNotification({ patient: p2, doctor: doc, startAt: new Date(Date.now() + 14 * 86_400_000) });

    const pastLease = new Date(Date.now() - 10_000);
    await Notification.updateOne(
      { _id: recoverable._id },
      { $set: { emailDeliveryStatus: 'SENDING', emailAttempts: 1, emailNextAttemptAt: pastLease } },
    );
    await Notification.updateOne(
      { _id: exhausted._id },
      { $set: { emailDeliveryStatus: 'SENDING', emailAttempts: 5, emailNextAttemptAt: pastLease } },
    );

    let sendCalls = 0;
    const res = await dispatchPendingWaitlistEmails({
      emailSender: { enabled: true, from: 'noreply@clinic.example', async send() { sendCalls += 1; return { accepted: true }; } },
      maxAttempts: 5,
      logger: captureLogger,
    });

    expect(sendCalls).toBe(1);
    expect(res.recoveredStale).toBe(2);
    expect(res.sent).toBe(1);
    expect(res.failed).toBe(1);
    expect((await Notification.findById(recoverable._id)).emailDeliveryStatus).toBe('SENT');
    expect((await Notification.findById(exhausted._id)).emailDeliveryStatus).toBe('FAILED');
  });

  it('7. runs catch-up phases in strict order and isolates SMTP failures cleanly', async () => {
    const doc = await makeDoctor('catchup');
    const holder = await makePatient('cu-hold');
    const p1 = await makePatient('cu-p1');
    const p2 = await makePatient('cu-p2');
    const p3 = await makePatient('cu-p3');

    // Scenario A: expired HELD appointment with p1 waiting
    const slotA = await makeSlot(doc._id, new Date(Date.now() + 15 * 86_400_000));
    const dateKeyA = toDoctorDateKey(slotA.startAt, doc.timezone);
    const heldAppt = await makeAppointment({
      patient: holder,
      doctor: doc,
      slot: slotA,
      status: 'HELD',
      paymentStatus: 'PENDING',
      holdExpiresAt: new Date(Date.now() - 60_000),
    });
    const wA = await waitlistService.joinWaitlist({ patientId: p1._id, doctorId: doc._id, dateKey: dateKeyA, requestId: 'r-cu-a' });

    // Scenario B: overdue OFFERED entry with p3 waiting
    const slotB = await makeSlot(doc._id, new Date(Date.now() + 16 * 86_400_000));
    const dateKeyB = toDoctorDateKey(slotB.startAt, doc.timezone);
    const bookedB = await makeAppointment({ patient: holder, doctor: doc, slot: slotB });
    const wB1 = await waitlistService.joinWaitlist({ patientId: p2._id, doctorId: doc._id, dateKey: dateKeyB, requestId: 'r-cu-b1' });
    const wB2 = await waitlistService.joinWaitlist({ patientId: p3._id, doctorId: doc._id, dateKey: dateKeyB, requestId: 'r-cu-b2' });
    await appointmentService.cancelAppointment({
      actorId: holder._id,
      actorRole: 'PATIENT',
      appointmentId: bookedB._id,
      reason: 'free slotB',
      requestId: 'r-cu-bcancel',
    });
    await WaitlistEntry.updateOne({ _id: wB1.id }, { $set: { offerExpiresAt: new Date(Date.now() - 60_000) } });
    await AvailabilitySlot.updateOne({ _id: slotB._id }, { $set: { offerExpiresAt: new Date(Date.now() - 60_000) } });

    let sendAttempts = 0;
    const failingSender = {
      enabled: true,
      from: 'noreply@clinic.example',
      async send() {
        sendAttempts += 1;
        throw new Error('SMTP unreachable');
      },
    };

    const runner = createWaitlistJobRunner({
      offerTtlMinutes: 30,
      emailSender: failingSender,
      maxAttempts: 5,
      retryBaseSeconds: 60,
      logger: captureLogger,
    });
    const summary = await runner.runOnce({ trigger: 'startup' });

    expect(summary.skipped).toBe(false);
    expect(summary.phaseErrorCount).toBe(0);
    expect((await Appointment.findById(heldAppt._id)).status).toBe('CANCELLED');
    expect((await WaitlistEntry.findById(wA.id)).status).toBe('OFFERED');
    expect((await WaitlistEntry.findById(wB1.id)).status).toBe('EXPIRED');
    expect((await WaitlistEntry.findById(wB2.id)).status).toBe('OFFERED');
    expect(sendAttempts).toBe(2); // wA + wB2 attempted; wB1 skipped as expired
  });

  it('8. enforces single-flight overlap guard, fake-timer cadence, clean stop(), and side-effect-free createApp()', async () => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const runner = createWaitlistJobRunner({
      releaseHoldsFn: async () => {
        await gate;
        return { releasedSlots: 0 };
      },
      expireOffersFn: async () => ({ expiredCount: 0 }),
      dispatchEmailsFn: async () => ({ sent: 0 }),
      logger: captureLogger,
    });

    const p1 = runner.runOnce({ trigger: 'interval' });
    await Promise.resolve();
    const p2 = await runner.runOnce({ trigger: 'interval' });
    expect(p2.skipped).toBe(true);
    expect(p2.reason).toBe('ALREADY_RUNNING');
    release();
    expect((await p1).skipped).toBe(false);

    vi.useFakeTimers();
    try {
      const releaseSpy = vi.fn(async () => ({ releasedSlots: 0 }));
      const expireSpy = vi.fn(async () => ({ expiredCount: 0 }));
      const dispatchSpy = vi.fn(async () => ({ sent: 0 }));

      const job = startWaitlistJob({
        intervalMs: DEFAULT_WAITLIST_SWEEP_INTERVAL_MS,
        runOnStart: true,
        releaseHoldsFn: releaseSpy,
        expireOffersFn: expireSpy,
        dispatchEmailsFn: dispatchSpy,
        logger: captureLogger,
      });

      expect(releaseSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(DEFAULT_WAITLIST_SWEEP_INTERVAL_MS - 1);
      expect(releaseSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(releaseSpy).toHaveBeenCalledTimes(2);
      expect(expireSpy).toHaveBeenCalledTimes(2);
      expect(dispatchSpy).toHaveBeenCalledTimes(2);

      job.stop();
      await vi.advanceTimersByTimeAsync(2 * DEFAULT_WAITLIST_SWEEP_INTERVAL_MS);
      expect(releaseSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }

    const intervalSpy = vi.spyOn(globalThis, 'setInterval');
    try {
      const sink = new Writable({ write(_c, _e, cb) { cb(); } });
      createApp({ config, logger: createLogger(config, sink), isDatabaseReady });
      const sweepCalls = intervalSpy.mock.calls.filter(
        (args) => args[1] === DEFAULT_WAITLIST_SWEEP_INTERVAL_MS,
      );
      expect(sweepCalls.length).toBe(0);
    } finally {
      intervalSpy.mockRestore();
    }
  });
});
