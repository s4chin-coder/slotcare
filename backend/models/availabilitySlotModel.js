// Responsibility: Persist lockable materialized doctor availability slots as the primary double-booking guard.
// Input/Output: Schedule-derived UTC slot records -> Mongoose availabilitySlot document with status and hold metadata.
// Invariant: Unique { doctorId, startAt } guarantees one slot per doctor/time; endAt is strictly after startAt.

import mongoose from 'mongoose';
import { SLOT_STATUSES } from '../constants/appointmentStates.js';

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const availabilitySlotSchema = new mongoose.Schema(
  {
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'doctor', required: true, index: true },
    startAt: { type: Date, required: true },
    endAt: {
      type: Date,
      required: true,
      validate: {
        validator(value) {
          return (
            this.startAt instanceof Date &&
            value instanceof Date &&
            value.getTime() > this.startAt.getTime()
          );
        },
        message: 'endAt must be strictly after startAt.',
      },
    },
    timezone: { type: String, required: true, trim: true, maxlength: 64 },
    status: { type: String, enum: SLOT_STATUSES, default: 'AVAILABLE', required: true },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'appointment', default: null },
    heldByPatientId: { type: mongoose.Schema.Types.ObjectId, ref: 'user', default: null },
    holdExpiresAt: { type: Date, default: null },
    offeredToPatientId: { type: mongoose.Schema.Types.ObjectId, ref: 'user', default: null },
    offeredWaitlistEntryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'waitlistEntry',
      default: null,
    },
    offerExpiresAt: { type: Date, default: null },
    scheduleVersion: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'scheduleVersion must be an integer.' },
    },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

availabilitySlotSchema.index({ doctorId: 1, startAt: 1 }, { unique: true });
availabilitySlotSchema.index({ status: 1, startAt: 1 });
availabilitySlotSchema.index({ appointmentId: 1 }, { sparse: true });
availabilitySlotSchema.index(
  { status: 1, offerExpiresAt: 1 },
  { partialFilterExpression: { status: 'OFFERED', offerExpiresAt: { $type: 'date' } } },
);

const availabilitySlotModel =
  mongoose.models.availabilitySlot ||
  mongoose.model('availabilitySlot', availabilitySlotSchema);

export default availabilitySlotModel;
