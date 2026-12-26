// Responsibility: Persist actor- and route-scoped idempotency records with SHA-256 request hashes and TTL expiry.
// Input/Output: Validated idempotency fields -> Mongoose idempotencyKey document with safe cached outcome metadata.
// Invariant: Unique { actorId, route, key } prevents duplicate mutations; TTL expiresAt index cleans stale keys automatically.

import mongoose from 'mongoose';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const idempotencyKeySchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
    route: { type: String, required: true, trim: true, maxlength: 120 },
    key: { type: String, required: true, trim: true, minlength: 8, maxlength: 128 },
    requestHash: { type: String, required: true, match: SHA256_HEX_REGEX },
    responseStatus: {
      type: Number,
      default: null,
      validate: {
        validator(value) {
          return value === null || (Number.isInteger(value) && value >= 100 && value <= 599);
        },
        message: 'responseStatus must be null or an integer HTTP status code.',
      },
    },
    responseReference: { type: String, default: null, maxlength: 120 },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

idempotencyKeySchema.index({ actorId: 1, route: 1, key: 1 }, { unique: true });
idempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyKey =
  mongoose.models.idempotencyKey || mongoose.model('idempotencyKey', idempotencyKeySchema);

export default IdempotencyKey;
