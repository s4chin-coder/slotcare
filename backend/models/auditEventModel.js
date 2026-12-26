// Responsibility: Persist append-only audit trail events capturing actor, target entity, action, and sanitized state diffs.
// Input/Output: Sanitized lifecycle event fields -> immutable Mongoose auditEvent document with createdAt only.
// Invariant: No updatedAt timestamp exists; application services only insert events and never mutate or delete them.

import mongoose from 'mongoose';

const AUDIT_ACTOR_ROLES = ['PATIENT', 'DOCTOR', 'ADMIN', 'SYSTEM'];

function stripInternalFields(_doc, ret) {
  delete ret.__v;
  return ret;
}

const auditEventSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    actorRole: { type: String, required: true, enum: AUDIT_ACTOR_ROLES },
    entityType: { type: String, required: true, trim: true, maxlength: 60 },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
    action: { type: String, required: true, trim: true, maxlength: 80 },
    safeBefore: { type: mongoose.Schema.Types.Mixed, default: null },
    safeAfter: { type: mongoose.Schema.Types.Mixed, default: null },
    requestId: { type: String, required: true, trim: true, maxlength: 64 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: { transform: stripInternalFields },
    toObject: { transform: stripInternalFields },
  },
);

auditEventSchema.index({ entityType: 1, entityId: 1, createdAt: 1 });
auditEventSchema.index({ actorId: 1, createdAt: 1 });

export const AuditEvent =
  mongoose.models.auditEvent || mongoose.model('auditEvent', auditEventSchema);

export default AuditEvent;
