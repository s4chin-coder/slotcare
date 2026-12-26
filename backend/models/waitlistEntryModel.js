// Responsibility: Persist patient FIFO waitlist entries per doctor/date (in doctor's IANA timezone) and active offer state.
// Input/Output: Validated waitlist entry fields -> Mongoose waitlistEntry document enforcing duplicate-entry and duplicate-offer guards.
// Invariant: At most one active WAITING/OFFERED entry per (patient, doctor, dateKey) and at most one OFFERED entry per slot.

import mongoose from 'mongoose';
import { WAITLIST_STATUSES } from '../constants/appointmentStates.js';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const waitlistEntrySchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'user', required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'doctor', required: true, index: true },
    dateKey: { type: String, required: true, trim: true, match: DATE_KEY_REGEX },
    timezone: { type: String, required: true, trim: true, maxlength: 64 },
    status: { type: String, enum: WAITLIST_STATUSES, default: 'WAITING', required: true },
    offeredSlotId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'availabilitySlot',
      default: null,
    },
    offeredSlotStartAt: { type: Date, default: null },
    offeredSlotEndAt: { type: Date, default: null },
    offerExpiresAt: { type: Date, default: null },
    offerCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: { validator: Number.isInteger, message: 'offerCount must be an integer.' },
    },
    claimedAppointmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'appointment',
      default: null,
    },
    leftAt: { type: Date, default: null },
    claimedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

waitlistEntrySchema.index(
  { patientId: 1, doctorId: 1, dateKey: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['WAITING', 'OFFERED'] } },
  },
);
waitlistEntrySchema.index(
  { offeredSlotId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'OFFERED', offeredSlotId: { $type: 'objectId' } },
  },
);
waitlistEntrySchema.index({ doctorId: 1, dateKey: 1, status: 1, createdAt: 1, _id: 1 });
waitlistEntrySchema.index({ status: 1, offerExpiresAt: 1 });

export const WaitlistEntry =
  mongoose.models.waitlistEntry || mongoose.model('waitlistEntry', waitlistEntrySchema);

export default WaitlistEntry;
