// Responsibility: Persist provider payment orders, verification hashes, and webhook event deduplication state.
// Input/Output: Validated order/webhook fields -> Mongoose payment document linked to appointment and patient.
// Invariant: Partial unique indexes on string providerPaymentId/providerEventId allow multiple pre-webhook null rows without E11000.

import mongoose from 'mongoose';

const PAYMENT_RECORD_STATUSES = [
  'CREATED',
  'CAPTURED',
  'FAILED',
  'REFUND_PENDING',
  'REFUNDED',
];
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const paymentSchema = new mongoose.Schema(
  {
    appointmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'appointment',
      required: true,
      index: true,
    },
    patientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'user',
      required: true,
    },
    provider: {
      type: String,
      enum: ['RAZORPAY'],
      default: 'RAZORPAY',
      required: true,
    },
    providerOrderId: { type: String, required: true, trim: true },
    providerPaymentId: { type: String, default: null },
    providerEventId: { type: String, default: null },
    amountMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'amountMinor must be an integer.' },
    },
    currency: { type: String, enum: ['INR'], default: 'INR', required: true },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      default: 'CREATED',
      required: true,
    },
    signatureVerifiedAt: { type: Date, default: null },
    rawEventHash: {
      type: String,
      default: null,
      validate: {
        validator(value) {
          return value === null || SHA256_HEX_REGEX.test(value);
        },
        message: 'rawEventHash must be null or a 64-character lowercase SHA-256 hex digest.',
      },
    },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

paymentSchema.index({ providerOrderId: 1 }, { unique: true });
paymentSchema.index(
  { providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } },
);
paymentSchema.index(
  { providerEventId: 1 },
  { unique: true, partialFilterExpression: { providerEventId: { $type: 'string' } } },
);
paymentSchema.index({ appointmentId: 1, status: 1 });

export const Payment = mongoose.models.payment || mongoose.model('payment', paymentSchema);
export default Payment;
