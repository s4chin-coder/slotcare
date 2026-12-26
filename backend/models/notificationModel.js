// Responsibility: Persist deduplicated in-app notification outbox records scoped to a single recipient.
// Input/Output: Notification event payload with dedupeKey -> Mongoose notification document tracking PERSISTED/READ state.
// Invariant: Unique dedupeKey ensures retries and replayed webhooks create at most one notification per domain event.

import mongoose from 'mongoose';

const RECIPIENT_ROLES = ['PATIENT', 'DOCTOR', 'ADMIN'];
const DELIVERY_STATUSES = ['PERSISTED', 'READ'];
const EMAIL_DELIVERY_STATUSES = [
  'NOT_REQUESTED',
  'PENDING',
  'SENDING',
  'SENT',
  'FAILED',
  'SKIPPED',
  'DEAD_LETTER',
];

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const notificationSchema = new mongoose.Schema(
  {
    recipientId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    recipientRole: { type: String, enum: RECIPIENT_ROLES, required: true },
    type: { type: String, required: true, trim: true, maxlength: 60 },
    appointmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'appointment', default: null },
    waitlistEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'waitlistEntry', default: null },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: null },
    dedupeKey: { type: String, required: true, trim: true, maxlength: 160 },
    deliveryStatus: {
      type: String,
      enum: DELIVERY_STATUSES,
      default: 'PERSISTED',
      required: true,
    },
    readAt: { type: Date, default: null },
    emailDeliveryStatus: {
      type: String,
      enum: EMAIL_DELIVERY_STATUSES,
      default: 'NOT_REQUESTED',
      required: true,
    },
    emailAttempts: { type: Number, default: 0, min: 0 },
    emailNextAttemptAt: { type: Date, default: null },
    emailLastAttemptAt: { type: Date, default: null },
    emailSentAt: { type: Date, default: null },
    emailLastError: { type: String, trim: true, maxlength: 240, default: '' },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

notificationSchema.index({ dedupeKey: 1 }, { unique: true });
notificationSchema.index({ recipientId: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ emailDeliveryStatus: 1, emailNextAttemptAt: 1, createdAt: 1 });

export const Notification =
  mongoose.models.notification || mongoose.model('notification', notificationSchema);

export default Notification;
