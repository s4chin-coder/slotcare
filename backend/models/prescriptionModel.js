// Responsibility: Persist doctor-authored consultation notes and structured prescriptions with revision history.
// Input/Output: Validated appointment/doctor/patient/medicines fields -> Mongoose prescription document.
// Invariant: Unique { appointmentId, revision } preserves immutable revisioning and caps medicines at 25 entries.

import mongoose from 'mongoose';

const MAX_MEDICINES = 25;

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const medicineItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    dosage: { type: String, required: true, trim: true, maxlength: 80 },
    frequency: { type: String, required: true, trim: true, maxlength: 80 },
    duration: { type: String, required: true, trim: true, maxlength: 80 },
    instructions: { type: String, trim: true, maxlength: 240, default: '' },
  },
  { _id: false },
);

const prescriptionSchema = new mongoose.Schema(
  {
    appointmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'appointment',
      required: true,
    },
    patientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'user',
      required: true,
    },
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'doctor',
      required: true,
    },
    diagnosisFreeText: { type: String, trim: true, maxlength: 1000, default: '' },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    medicines: {
      type: [medicineItemSchema],
      default: [],
      validate: {
        validator(items) {
          return Array.isArray(items) && items.length <= MAX_MEDICINES;
        },
        message: `At most ${MAX_MEDICINES} medicines are allowed per prescription.`,
      },
    },
    issuedAt: { type: Date, required: true },
    revision: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      validate: { validator: Number.isInteger, message: 'revision must be an integer.' },
    },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

prescriptionSchema.index({ appointmentId: 1, revision: 1 }, { unique: true });
prescriptionSchema.index({ patientId: 1, issuedAt: -1 });
prescriptionSchema.index({ doctorId: 1, issuedAt: -1 });

export const Prescription =
  mongoose.models.prescription || mongoose.model('prescription', prescriptionSchema);

export default Prescription;
