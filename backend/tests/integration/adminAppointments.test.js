// Responsibility: Verify Admin clinic-wide appointments listing RBAC, validation, filtering, pagination, sorting, and privacy.
// Input/Output: Real Express 5 app + MongoMemoryReplSet -> HTTP and JSON privacy assertions via Vitest.
// Invariant: Zero internal DB mocks; verifies soft-deleted doctor visits, REFUND_PENDING filtering, and ReDoS-safe search.

import { Writable } from 'node:stream';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../../config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from '../../config/mongodb.js';
import { createApp, createLogger } from '../../app.js';
import { hashPassword, signAccessToken } from '../../services/authService.js';
import User from '../../models/userModel.js';
import Doctor from '../../models/doctorModel.js';
import AvailabilitySlot from '../../models/availabilitySlotModel.js';
import Appointment from '../../models/appointmentModel.js';
import Payment from '../../models/paymentModel.js';
import Prescription from '../../models/prescriptionModel.js';
import Notification from '../../models/notificationModel.js';
import AuditEvent from '../../models/auditEventModel.js';
import IdempotencyKey from '../../models/idempotencyKeyModel.js';

const SECRET_CLINICAL_NOTE = 'CONFIDENTIAL_FOLLOWUP_NOTE_XYZ';
const SECRET_MEDICINE = 'SecretMedName999';

let replSet;
let config;
let app;
let adminToken;
let patient1;
let patient1Token;
let patient2;
let doctorActive;
let doctorRemoved;
let doctorToken;
let appts = {};

const fakeImageStorage = {
  async upload() {
    return { publicId: 'slotcare/doctors/stub', secureUrl: 'https://res.cloudinary.com/demo/stub.png' };
  },
  async destroy() {
    return { destroyed: true };
  },
};

describe('Admin All Appointments Integration Suite (MongoMemoryReplSet)', () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    const mongoUri = replSet.getUri('slotcare_admin_appointments_test');

    config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4003',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'admin-appt-test-jwt-secret-key-123456',
      JWT_ISSUER: 'slotcare-api-test',
      JWT_AUDIENCE: 'slotcare-clients-test',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5174',
      CLOUDINARY_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'demo-key',
      CLOUDINARY_SECRET_KEY: 'demo-secret',
      RAZORPAY_KEY_ID: 'rzp_test_admin_appt',
      RAZORPAY_KEY_SECRET: 'demo_rp_secret',
      RAZORPAY_WEBHOOK_SECRET: 'admin_appt_webhook_secret_123456',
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
      Prescription.init(),
      Notification.init(),
      AuditEvent.init(),
      IdempotencyKey.init(),
    ]);

    const pwHash = await hashPassword('ApptPass!123');
    const adminUser = await User.create({
      name: 'Admin User',
      email: 'admin.appt@clinic.example',
      passwordHash: pwHash,
      role: 'ADMIN',
      active: true,
    });
    patient1 = await User.create({
      name: 'Asha Verma',
      email: 'asha.verma@clinic.example',
      passwordHash: pwHash,
      role: 'PATIENT',
      active: true,
    });
    patient2 = await User.create({
      name: 'Rohan Mehta',
      email: 'rohan.mehta@clinic.example',
      passwordHash: pwHash,
      role: 'PATIENT',
      active: true,
    });

    doctorActive = await Doctor.create({
      name: 'Dr. Priya Kapoor',
      email: 'priya.kapoor@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'Dermatologist',
      qualifications: 'MBBS, DDVL',
      experienceYears: 7,
      consultationFeeMinor: 60000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: true,
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    doctorRemoved = await Doctor.create({
      name: 'Dr. Vikram Joshi',
      email: 'vikram.joshi@clinic.example',
      passwordHash: pwHash,
      role: 'DOCTOR',
      speciality: 'General physician',
      qualifications: 'MBBS, MD',
      experienceYears: 11,
      consultationFeeMinor: 50000,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      active: true,
      acceptingBookings: true,
      scheduleVersion: 1,
      tokenVersion: 1,
      deletedAt: null,
    });

    adminToken = signAccessToken({ id: adminUser._id, role: 'ADMIN', tokenVersion: 1 }, config);
    patient1Token = signAccessToken({ id: patient1._id, role: 'PATIENT', tokenVersion: 1 }, config);
    doctorToken = signAccessToken({ id: doctorActive._id, role: 'DOCTOR', tokenVersion: 1 }, config);

    app = createApp({
      config,
      logger,
      isDatabaseReady,
      services: { imageStorage: fakeImageStorage },
    });

    // Helper to create slots & appointments across dates
    const makeSlotAndAppt = async ({ doctor, patient, dayOffset, hourUtc, status, paymentStatus, feeMinor }) => {
      const base = new Date('2027-01-10T00:00:00.000Z');
      const startAt = new Date(base.getTime() + dayOffset * 86_400_000 + hourUtc * 3_600_000);
      const endAt = new Date(startAt.getTime() + 30 * 60_000);
      const slot = await AvailabilitySlot.create({
        doctorId: doctor._id,
        startAt,
        endAt,
        timezone: doctor.timezone,
        status: status === 'HELD' ? 'HELD' : 'BOOKED',
        holdExpiresAt: status === 'HELD' ? new Date(startAt.getTime() + 10 * 60_000) : null,
        scheduleVersion: 1,
      });
      const appt = await Appointment.create({
        patientId: patient._id,
        doctorId: doctor._id,
        slotId: slot._id,
        startAt,
        endAt,
        timezone: doctor.timezone,
        status,
        feeMinor,
        currency: 'INR',
        paymentStatus,
        statusVersion: 1,
        noShowReason: status === 'NO_SHOW' ? 'Did not arrive' : '',
        snapshots: {
          patientName: patient.name,
          doctorName: doctor.name,
          doctorSpeciality: doctor.speciality,
        },
      });
      await AvailabilitySlot.updateOne({ _id: slot._id }, { $set: { appointmentId: appt._id } });
      return appt;
    };

    appts.completedWithRx = await makeSlotAndAppt({
      doctor: doctorRemoved,
      patient: patient1,
      dayOffset: 0,
      hourUtc: 4,
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      feeMinor: 50000,
    });
    await Prescription.create({
      appointmentId: appts.completedWithRx._id,
      patientId: patient1._id,
      doctorId: doctorRemoved._id,
      diagnosisFreeText: 'Private diagnosis summary',
      notes: SECRET_CLINICAL_NOTE,
      medicines: [{ name: SECRET_MEDICINE, dosage: '500mg', frequency: 'BID', duration: '5 days' }],
      issuedAt: new Date('2027-01-10T05:00:00.000Z'),
      revision: 1,
    });

    appts.confirmedFuturePaid = await makeSlotAndAppt({
      doctor: doctorRemoved,
      patient: patient2,
      dayOffset: 5,
      hourUtc: 6,
      status: 'CONFIRMED',
      paymentStatus: 'PAID',
      feeMinor: 50000,
    });
    await Payment.create({
      appointmentId: appts.confirmedFuturePaid._id,
      patientId: patient2._id,
      provider: 'RAZORPAY',
      providerOrderId: 'order_rm_paid_1',
      providerPaymentId: 'pay_rm_paid_1',
      amountMinor: 50000,
      currency: 'INR',
      status: 'CAPTURED',
    });

    appts.heldActive = await makeSlotAndAppt({
      doctor: doctorActive,
      patient: patient1,
      dayOffset: 10,
      hourUtc: 4,
      status: 'HELD',
      paymentStatus: 'PENDING',
      feeMinor: 60000,
    });

    appts.confirmedActive = await makeSlotAndAppt({
      doctor: doctorActive,
      patient: patient2,
      dayOffset: 12,
      hourUtc: 5,
      status: 'CONFIRMED',
      paymentStatus: 'PAID',
      feeMinor: 60000,
    });

    appts.noShowActive = await makeSlotAndAppt({
      doctor: doctorActive,
      patient: patient1,
      dayOffset: 2,
      hourUtc: 7,
      status: 'NO_SHOW',
      paymentStatus: 'PAID',
      feeMinor: 60000,
    });

    // Soft-delete doctorRemoved via Task 1 endpoint -> turns confirmedFuturePaid into CANCELLED + REFUND_PENDING
    const delRes = await request(app)
      .delete(`/api/v1/clinic/admin/doctors/${doctorRemoved._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Relocated' });
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.summary.refundPendingCount).toBe(1);
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (replSet) {
      await replSet.stop();
    }
  }, 30_000);

  it('1. enforces RBAC on GET /api/v1/clinic/admin/appointments', async () => {
    expect((await request(app).get('/api/v1/clinic/admin/appointments')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/clinic/admin/appointments').set('Authorization', `Bearer ${patient1Token}`)).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/clinic/admin/appointments').set('Authorization', `Bearer ${doctorToken}`)).status,
    ).toBe(403);
  });

  it('2. validates query parameters strictly with 422 and fieldErrors', async () => {
    const cases = [
      'status=UNKNOWN',
      'paymentStatus=UNKNOWN',
      'doctorId=not-an-id',
      'patientId=123',
      'from=not-a-date',
      'from=2027-02-01&to=2027-01-01',
      'limit=51',
      'page=0',
      'sort=fee_magic',
    ];

    for (const qs of cases) {
      const res = await request(app)
        .get(`/api/v1/clinic/admin/appointments?${qs}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status, `expected 422 for ?${qs}`).toBe(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.fieldErrors).toBeTruthy();
    }
  });

  it('3. paginates, sorts, filters (incl. soft-deleted doctors & REFUND_PENDING), escapes regex q, and protects privacy', async () => {
    // Pagination (5 total -> page=1&limit=2, page=2&limit=2 disjoint)
    const p1 = await request(app)
      .get('/api/v1/clinic/admin/appointments?page=1&limit=2&sort=slot_asc')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(p1.status).toBe(200);
    expect(p1.body.data.pagination).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });

    const p2 = await request(app)
      .get('/api/v1/clinic/admin/appointments?page=2&limit=2&sort=slot_asc')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(p2.status).toBe(200);
    const ids1 = p1.body.data.items.map((x) => x.id);
    const ids2 = p2.body.data.items.map((x) => x.id);
    expect(ids1.some((id) => ids2.includes(id))).toBe(false);

    // Sort slot_asc vs slot_desc
    const desc = await request(app)
      .get('/api/v1/clinic/admin/appointments?page=1&limit=5&sort=slot_desc')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(desc.status).toBe(200);
    expect(new Date(desc.body.data.items[0].startAt).getTime()).toBeGreaterThan(
      new Date(desc.body.data.items[4].startAt).getTime(),
    );

    // Privacy check: zero clinical notes, medicines, passwordHash, tokenVersion, idempotencyKey
    const serialized = JSON.stringify(desc.body);
    expect(serialized).not.toContain(SECRET_CLINICAL_NOTE);
    expect(serialized).not.toContain(SECRET_MEDICINE);
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('tokenVersion');
    expect(serialized).not.toContain('idempotencyKey');
    expect(serialized).not.toContain('Private diagnosis summary');

    // Filter by status
    const noShowRes = await request(app)
      .get('/api/v1/clinic/admin/appointments?status=NO_SHOW')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(noShowRes.status).toBe(200);
    expect(noShowRes.body.data.pagination.total).toBe(1);
    expect(noShowRes.body.data.items[0].id).toBe(String(appts.noShowActive._id));

    // Filter by paymentStatus=REFUND_PENDING
    const refundRes = await request(app)
      .get('/api/v1/clinic/admin/appointments?paymentStatus=REFUND_PENDING')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.pagination.total).toBe(1);
    expect(refundRes.body.data.items[0].id).toBe(String(appts.confirmedFuturePaid._id));
    expect(refundRes.body.data.items[0].doctor.doctorRemoved).toBe(true);
    expect(refundRes.body.data.items[0].cancellation.cancelledByRole).toBe('ADMIN');

    // Filter by soft-deleted doctorId returns both COMPLETED and CANCELLED history
    const rmDocRes = await request(app)
      .get(`/api/v1/clinic/admin/appointments?doctorId=${doctorRemoved._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(rmDocRes.status).toBe(200);
    expect(rmDocRes.body.data.pagination.total).toBe(2);
    expect(rmDocRes.body.data.items.every((item) => item.doctor.doctorRemoved === true)).toBe(true);

    // Filter by patientId
    const patRes = await request(app)
      .get(`/api/v1/clinic/admin/appointments?patientId=${patient2._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(patRes.status).toBe(200);
    expect(patRes.body.data.pagination.total).toBe(2);

    // Inclusive date range YYYY-MM-DD
    const dateRes = await request(app)
      .get('/api/v1/clinic/admin/appointments?from=2027-01-12&to=2027-01-15')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dateRes.status).toBe(200);
    expect(dateRes.body.data.pagination.total).toBe(2);

    // Exact ObjectId search q
    const idSearch = await request(app)
      .get(`/api/v1/clinic/admin/appointments?q=${appts.heldActive._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(idSearch.status).toBe(200);
    expect(idSearch.body.data.pagination.total).toBe(1);
    expect(idSearch.body.data.items[0].id).toBe(String(appts.heldActive._id));
    expect(idSearch.body.data.items[0].holdExpiresAt).toBeTruthy();

    // Text search q
    const txtSearch = await request(app)
      .get('/api/v1/clinic/admin/appointments?q=Dermatologist')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(txtSearch.status).toBe(200);
    expect(txtSearch.body.data.pagination.total).toBe(3);

    // ReDoS / regex metacharacters escaped safely (no 500!)
    const regexSafe = await request(app)
      .get(`/api/v1/clinic/admin/appointments?q=${encodeURIComponent('[.*+?()\\')}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(regexSafe.status).toBe(200);
    expect(regexSafe.body.data.pagination.total).toBe(0);
    expect(new mongoose.Types.ObjectId(idSearch.body.data.items[0].id)).toBeTruthy();
  });

  it('4. excludes malformed legacy appointment documents without throwing CastError 500', async () => {
    await Appointment.collection.insertOne({
      cancelled: false,
      isCompleted: false,
      payment: true,
      deletedAt: null,
    });

    const res = await request(app)
      .get('/api/v1/clinic/admin/appointments?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.pagination.total).toBe(5);
    expect(res.body.data.items).toHaveLength(5);
  });
});
