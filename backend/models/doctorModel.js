// Responsibility: Persist doctor profiles, minor-unit consultation fees, and weekly/leave schedule configuration.
// Input/Output: Validated doctor profile/schedule fields -> Mongoose doctor document with auth fields hidden by default.
// Invariant: No slots_booked booking state exists here (AvailabilitySlot is authoritative); fee is non-negative integer minor units.

import mongoose from 'mongoose';

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function stripSensitiveFields(_doc, ret) {
  delete ret.passwordHash;
  delete ret.tokenVersion;
  delete ret.__v;
  return ret;
}

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, trim: true, maxlength: 160, default: '' },
    line2: { type: String, trim: true, maxlength: 160, default: '' },
    city: { type: String, trim: true, maxlength: 80, default: '' },
    state: { type: String, trim: true, maxlength: 80, default: '' },
    postalCode: { type: String, trim: true, maxlength: 20, default: '' },
  },
  { _id: false },
);

const breakWindowSchema = new mongoose.Schema(
  {
    startTime: { type: String, required: true, match: TIME_HH_MM_REGEX },
    endTime: { type: String, required: true, match: TIME_HH_MM_REGEX },
  },
  { _id: false },
);

const weeklyHourSchema = new mongoose.Schema(
  {
    dayOfWeek: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
      validate: { validator: Number.isInteger, message: 'dayOfWeek must be an integer.' },
    },
    startTime: { type: String, required: true, match: TIME_HH_MM_REGEX },
    endTime: { type: String, required: true, match: TIME_HH_MM_REGEX },
    slotDurationMinutes: {
      type: Number,
      default: 30,
      min: 15,
      max: 120,
      validate: { validator: Number.isInteger, message: 'slotDurationMinutes must be an integer.' },
    },
    breaks: { type: [breakWindowSchema], default: [] },
  },
  { _id: false },
);

const leaveRangeSchema = new mongoose.Schema(
  {
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false },
);

const scheduleSchema = new mongoose.Schema(
  {
    weeklyHours: { type: [weeklyHourSchema], default: [] },
    leaveRanges: { type: [leaveRangeSchema], default: [] },
  },
  { _id: false },
);

const doctorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['DOCTOR'], default: 'DOCTOR', required: true },
    speciality: { type: String, required: true, trim: true, maxlength: 100 },
    qualifications: { type: String, trim: true, maxlength: 200, default: '' },
    experienceYears: {
      type: Number,
      default: 0,
      min: 0,
      max: 80,
      validate: { validator: Number.isInteger, message: 'experienceYears must be an integer.' },
    },
    consultationFeeMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'consultationFeeMinor must be an integer.' },
    },
    currency: { type: String, enum: ['INR'], default: 'INR', required: true },
    about: { type: String, trim: true, maxlength: 2000, default: '' },
    profileImage: { type: String, trim: true, maxlength: 2048, default: '' },
    profileImagePublicId: { type: String, trim: true, maxlength: 256, default: '' },
    address: { type: addressSchema, default: () => ({}) },
    active: { type: Boolean, default: true },
    acceptingBookings: { type: Boolean, default: true },
    timezone: { type: String, trim: true, maxlength: 64, default: 'Asia/Kolkata' },
    schedule: { type: scheduleSchema, default: () => ({ weeklyHours: [], leaveRanges: [] }) },
    scheduleVersion: {
      type: Number,
      default: 1,
      min: 1,
      validate: { validator: Number.isInteger, message: 'scheduleVersion must be an integer.' },
    },
    tokenVersion: { type: Number, default: 1, min: 1, select: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'user', default: null },
    deletionReason: { type: String, trim: true, maxlength: 300, default: '' },
  },
  {
    timestamps: true,
    toJSON: { transform: stripSensitiveFields },
    toObject: { transform: stripSensitiveFields },
  },
);

doctorSchema.index({ speciality: 1, active: 1, acceptingBookings: 1 });
doctorSchema.index({ active: 1, name: 1 });

const doctorModel = mongoose.models.doctor || mongoose.model('doctor', doctorSchema);
export default doctorModel;
