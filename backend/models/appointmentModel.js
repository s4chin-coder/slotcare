// Responsibility: Persist canonical appointment records with a single lifecycle status and minor-unit fee snapshot.
// Input/Output: Server-computed appointment fields -> Mongoose appointment document referencing patient, doctor, and slot.
// Invariant: Partial unique { doctorId, activeReservationKey } allows slot history while blocking concurrent active bookings.

import mongoose from 'mongoose';
import { APPOINTMENT_STATUSES, PAYMENT_STATUSES } from '../constants/appointmentStates.js';

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const cancellationSchema = new mongoose.Schema(
  {
    cancelledByRole: {
      type: String,
      enum: ['PATIENT', 'DOCTOR', 'ADMIN', 'SYSTEM'],
      required: true,
    },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    cancelledAt: { type: Date, required: true },
  },
  { _id: false },
);

const snapshotsSchema = new mongoose.Schema(
  {
    patientName: { type: String, trim: true, maxlength: 120, default: '' },
    doctorName: { type: String, trim: true, maxlength: 120, default: '' },
    doctorSpeciality: { type: String, trim: true, maxlength: 100, default: '' },
  },
  { _id: false },
);

const appointmentSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'user', required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'doctor', required: true, index: true },
    slotId: { type: mongoose.Schema.Types.ObjectId, ref: 'availabilitySlot', required: true, index: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    timezone: { type: String, required: true, trim: true, maxlength: 64 },
    status: { type: String, enum: APPOINTMENT_STATUSES, default: 'HELD', required: true },
    feeMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'feeMinor must be an integer.' },
    },
    currency: { type: String, enum: ['INR'], default: 'INR', required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'PENDING', required: true },
    activeReservationKey: { type: String, default: undefined },
    statusVersion: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      validate: { validator: Number.isInteger, message: 'statusVersion must be an integer.' },
    },
    cancellation: { type: cancellationSchema, default: null },
    noShowReason: { type: String, trim: true, maxlength: 300, default: '' },
    snapshots: { type: snapshotsSchema, default: () => ({}) },
    deletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

appointmentSchema.index(
  { doctorId: 1, activeReservationKey: 1 },
  { unique: true, partialFilterExpression: { activeReservationKey: { $type: 'string' } } },
);
appointmentSchema.index({ patientId: 1, startAt: 1 });
appointmentSchema.index({ doctorId: 1, startAt: 1 });
appointmentSchema.index({ status: 1, startAt: 1 });
appointmentSchema.index({ paymentStatus: 1, startAt: -1 });

const appointmentModel =
  mongoose.models.appointment || mongoose.model('appointment', appointmentSchema);

export default appointmentModel;
