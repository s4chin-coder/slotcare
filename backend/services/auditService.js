// Responsibility: Provide deterministic request hashing, metadata redaction, append-only audit writes, and idempotency reservation.
// Input/Output: Payloads/keys/audit events -> SHA-256 digests, sanitized snapshots, replay descriptors, or inserted documents.
// Invariant: Exposes zero audit update/delete methods, strips sensitive keys/PII/notes before persistence, and detects key reuse.

import crypto from 'node:crypto';
import AuditEvent from '../models/auditEventModel.js';
import IdempotencyKey from '../models/idempotencyKeyModel.js';
import { AppError } from '../utils/appError.js';

const BLOCKED_KEY_REGEX =
  /password|hash|token|secret|authorization|cookie|signature|rawbody|webhookbody|notes|diagnosis|medicine|address|phone|email/i;
const MAX_SANITIZE_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 200;

function isObjectIdLike(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.toHexString === 'function' &&
    /^[0-9a-f]{24}$/i.test(String(value.toHexString()))
  );
}

function normalizeForStringify(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (isObjectIdLike(value)) {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForStringify(item));
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const entry = value[key];
      if (entry !== undefined) {
        sorted[key] = normalizeForStringify(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function stableStringify(value) {
  return JSON.stringify(normalizeForStringify(value));
}

export function hashRequestPayload(payload) {
  const serialized = stableStringify(payload ?? null) ?? 'null';
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

export function sanitizeAuditMetadata(value, depth = 0) {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (isObjectIdLike(value)) {
    return value.toString();
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return '[Truncated]';
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeAuditMetadata(item, depth + 1));
  }
  if (typeof value === 'object') {
    const sanitized = {};
    for (const key of Object.keys(value)) {
      if (BLOCKED_KEY_REGEX.test(key)) {
        continue;
      }
      const entry = value[key];
      if (entry === undefined) {
        continue;
      }
      sanitized[key] = sanitizeAuditMetadata(entry, depth + 1);
    }
    return sanitized;
  }
  return null;
}

function resolveExistingKey(existing, requestHash) {
  if (existing.requestHash !== requestHash) {
    throw AppError.conflict(
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request payload.',
    );
  }
  if (existing.responseStatus !== null && existing.responseStatus !== undefined) {
    return {
      replayed: true,
      record: existing,
      responseStatus: existing.responseStatus,
      responseReference: existing.responseReference,
      responseBody: existing.responseBody,
    };
  }
  throw AppError.conflict(
    'IDEMPOTENCY_KEY_IN_PROGRESS',
    'A request with this Idempotency-Key is already being processed.',
  );
}

export function createAuditService({
  auditEventModel = AuditEvent,
  idempotencyKeyModel = IdempotencyKey,
} = {}) {
  async function findKeyRecord(filter, session) {
    const query = idempotencyKeyModel.findOne(filter);
    return session ? query.session(session) : query;
  }

  async function recordAuditEvent(
    {
      actorId = null,
      actorRole,
      entityType,
      entityId,
      action,
      safeBefore = null,
      safeAfter = null,
      requestId,
    },
    { session } = {},
  ) {
    const doc = {
      actorId,
      actorRole,
      entityType,
      entityId,
      action,
      safeBefore: sanitizeAuditMetadata(safeBefore),
      safeAfter: sanitizeAuditMetadata(safeAfter),
      requestId,
    };

    const created = session
      ? await auditEventModel.create([doc], { session })
      : await auditEventModel.create([doc]);

    return Array.isArray(created) ? created[0] : created;
  }

  async function findOrReserveKey({
    actorId,
    route,
    key,
    requestHash,
    ttlHours = 24,
    session,
  } = {}) {
    const filter = { actorId, route, key };
    const existing = await findKeyRecord(filter, session);

    if (existing) {
      return resolveExistingKey(existing, requestHash);
    }

    const doc = {
      actorId,
      route,
      key,
      requestHash,
      responseStatus: null,
      responseReference: null,
      responseBody: null,
      expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
    };

    try {
      const created = session
        ? await idempotencyKeyModel.create([doc], { session })
        : await idempotencyKeyModel.create([doc]);
      const record = Array.isArray(created) ? created[0] : created;
      return { replayed: false, record };
    } catch (err) {
      if (err?.code === 11000) {
        const racer = await findKeyRecord(filter, session);
        if (racer) {
          return resolveExistingKey(racer, requestHash);
        }
      }
      throw err;
    }
  }

  async function finalizeIdempotencyKey({
    id,
    status,
    responseReference = null,
    responseBody = null,
    session,
  } = {}) {
    const safeBody = sanitizeAuditMetadata(responseBody);
    const options = session
      ? { returnDocument: 'after', session }
      : { returnDocument: 'after' };

    return idempotencyKeyModel.findByIdAndUpdate(
      id,
      {
        $set: {
          responseStatus: status,
          responseReference,
          responseBody: safeBody,
        },
      },
      options,
    );
  }

  return {
    recordAuditEvent,
    findOrReserveKey,
    finalizeIdempotencyKey,
  };
}
