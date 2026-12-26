// Responsibility: Handle password hashing, short-lived HS256 JWT issuance/verification, registration, login, and active-account lookup.
// Input/Output: Validated credentials/tokens -> safe allow-listed account projections and 15-minute access tokens, or typed AppError.
// Invariant: No plaintext credentials, password hashes, or tokenVersion values are returned or logged; login failures stay generic.

import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import User from '../models/userModel.js';
import Doctor from '../models/doctorModel.js';
import { configureCloudinary, destroyImage, uploadSanitizedImage } from '../config/cloudinary.js';
import { validateImageBuffer } from '../middlewares/multer.js';
import { createAuditService } from './auditService.js';
import { AppError } from '../utils/appError.js';
import { normalizeEmail } from '../validators/common.js';

const PATIENT_AVATAR_FOLDER = 'slotcare/patients';

function createDefaultImageStorage(config) {
  let configured = false;
  const ensureConfigured = () => {
    if (!configured) {
      configureCloudinary(config);
      configured = true;
    }
  };

  return {
    async upload(buffer, { folder = PATIENT_AVATAR_FOLDER } = {}) {
      try {
        ensureConfigured();
      } catch (err) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Image upload service is not configured.',
          { cause: err },
        );
      }
      return uploadSanitizedImage(buffer, { folder });
    },
    async destroy(publicId) {
      if (!publicId) return { destroyed: false };
      try {
        ensureConfigured();
      } catch {
        return { destroyed: false };
      }
      return destroyImage(publicId);
    },
  };
}

const BCRYPT_COST = 12;
const ACCESS_TOKEN_TTL = '15m';
const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 900;
const VALID_ROLES = ['PATIENT', 'DOCTOR', 'ADMIN'];
const GENERIC_CREDENTIALS_MESSAGE = 'Invalid email or password.';
const SHARED_DEMO_EMAIL_REGEX = /\.demo@slotcare\.example$/i;

let dummyHashPromise = null;

function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash('slotcare-timing-dummy-value', BCRYPT_COST);
  }
  return dummyHashPromise;
}

export async function hashPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

export function signAccessToken({ id, role, tokenVersion }, config) {
  if (!VALID_ROLES.includes(role)) {
    throw new Error('Invalid role for access token.');
  }
  if (!Number.isInteger(tokenVersion) || tokenVersion < 1) {
    throw new Error('Invalid tokenVersion for access token.');
  }

  return jwt.sign({ role, tokenVersion }, config.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: ACCESS_TOKEN_TTL,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    subject: String(id),
  });
}

export function verifyAccessToken(token, config) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw AppError.unauthorized('INVALID_TOKEN', 'Please sign in again.');
  }

  let payload;
  try {
    payload = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
  } catch (err) {
    throw AppError.unauthorized('INVALID_TOKEN', 'Please sign in again.', { cause: err });
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    !VALID_ROLES.includes(payload.role) ||
    !Number.isInteger(payload.tokenVersion) ||
    payload.tokenVersion < 1
  ) {
    throw AppError.unauthorized('INVALID_TOKEN', 'Please sign in again.');
  }

  return {
    sub: payload.sub,
    role: payload.role,
    tokenVersion: payload.tokenVersion,
    iss: payload.iss,
    aud: payload.aud,
    exp: payload.exp,
    iat: payload.iat,
  };
}

export function toSafeAccount(doc, roleOverride) {
  const role = roleOverride ?? doc.role;
  const id = String(doc._id ?? doc.id);

  if (role === 'DOCTOR') {
    return {
      id,
      name: doc.name,
      email: doc.email,
      role: 'DOCTOR',
      speciality: doc.speciality,
      qualifications: doc.qualifications ?? '',
      experienceYears: doc.experienceYears ?? 0,
      consultationFeeMinor: doc.consultationFeeMinor,
      currency: doc.currency ?? 'INR',
      about: doc.about ?? '',
      profileImage: doc.profileImage ?? '',
      address: doc.address ?? {},
      active: Boolean(doc.active),
      acceptingBookings: Boolean(doc.acceptingBookings),
      timezone: doc.timezone ?? 'Asia/Kolkata',
      scheduleVersion: doc.scheduleVersion ?? 1,
      createdAt: doc.createdAt ?? null,
      updatedAt: doc.updatedAt ?? null,
    };
  }

  return {
    id,
    name: doc.name,
    email: doc.email,
    role,
    phone: doc.phone ?? '',
    profileImage: doc.profileImage ?? '',
    address: doc.address ?? {},
    gender: doc.gender ?? 'NOT_SPECIFIED',
    dateOfBirth: doc.dateOfBirth ?? null,
    active: Boolean(doc.active),
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

export function createAuthService({
  config,
  userModel = User,
  doctorModel = Doctor,
  auditService = createAuditService(),
  imageStorage = null,
  logger = null,
}) {
  const storage = imageStorage ?? createDefaultImageStorage(config);

  async function safeDestroyAsset(publicId, requestId, targetStorage = storage) {
    if (!publicId) return;
    try {
      const result = await targetStorage.destroy(publicId);
      if (result && result.destroyed === false) {
        logger?.warn?.(
          { action: 'PATIENT_AVATAR_CLEANUP_FAILED', requestId },
          'best-effort avatar cleanup did not confirm deletion',
        );
      }
    } catch {
      logger?.warn?.(
        { action: 'PATIENT_AVATAR_CLEANUP_FAILED', requestId },
        'best-effort avatar cleanup failed',
      );
    }
  }
  async function registerPatient({ name, email, password, phone = '' }) {
    const normalizedEmail = normalizeEmail(email);

    const existing = await userModel.findOne({ email: normalizedEmail });
    if (existing) {
      throw AppError.conflict('EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(password);

    let created;
    try {
      created = await userModel.create({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: 'PATIENT',
        phone: typeof phone === 'string' ? phone.trim() : '',
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw AppError.conflict('EMAIL_ALREADY_EXISTS', 'An account with this email already exists.', {
          cause: err,
        });
      }
      throw err;
    }

    const tokenVersion = created.tokenVersion ?? 1;
    const accessToken = signAccessToken(
      { id: created._id, role: 'PATIENT', tokenVersion },
      config,
    );

    return {
      account: toSafeAccount(created, 'PATIENT'),
      accessToken,
      expiresInSeconds: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  async function loginUser({ email, password, requiredRole }) {
    const normalizedEmail = normalizeEmail(email);
    const doc = await userModel
      .findOne({ email: normalizedEmail, deletedAt: null })
      .select('+passwordHash +tokenVersion');

    if (!doc) {
      await verifyPassword(password, await getDummyHash());
      throw AppError.unauthorized('INVALID_CREDENTIALS', GENERIC_CREDENTIALS_MESSAGE);
    }

    const passwordOk = await verifyPassword(password, doc.passwordHash);
    if (!doc.active || !passwordOk || (requiredRole && doc.role !== requiredRole)) {
      throw AppError.unauthorized('INVALID_CREDENTIALS', GENERIC_CREDENTIALS_MESSAGE);
    }

    const accessToken = signAccessToken(
      { id: doc._id, role: doc.role, tokenVersion: doc.tokenVersion },
      config,
    );

    return {
      account: toSafeAccount(doc, doc.role),
      accessToken,
      expiresInSeconds: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  async function loginDoctor({ email, password }) {
    const normalizedEmail = normalizeEmail(email);
    const doc = await doctorModel
      .findOne({ email: normalizedEmail, deletedAt: null })
      .select('+passwordHash +tokenVersion');

    if (!doc) {
      await verifyPassword(password, await getDummyHash());
      throw AppError.unauthorized('INVALID_CREDENTIALS', GENERIC_CREDENTIALS_MESSAGE);
    }

    const passwordOk = await verifyPassword(password, doc.passwordHash);
    if (!doc.active || !passwordOk) {
      throw AppError.unauthorized('INVALID_CREDENTIALS', GENERIC_CREDENTIALS_MESSAGE);
    }

    const accessToken = signAccessToken(
      { id: doc._id, role: 'DOCTOR', tokenVersion: doc.tokenVersion },
      config,
    );

    return {
      account: toSafeAccount(doc, 'DOCTOR'),
      accessToken,
      expiresInSeconds: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  async function getActiveAccount({ userId, role, tokenVersion }) {
    if (!VALID_ROLES.includes(role)) {
      throw AppError.unauthorized('INVALID_TOKEN', 'Please sign in again.');
    }

    const model = role === 'DOCTOR' ? doctorModel : userModel;
    const doc = await model
      .findOne({ _id: userId, deletedAt: null })
      .select('+tokenVersion');

    if (
      !doc ||
      !doc.active ||
      doc.tokenVersion !== tokenVersion ||
      (role !== 'DOCTOR' && doc.role !== role)
    ) {
      throw AppError.unauthorized('INVALID_TOKEN', 'Please sign in again.');
    }

    return toSafeAccount(doc, role);
  }

  async function updatePatientProfile({ userId, updates }) {
    const allowedSet = {};
    if (updates.name !== undefined) allowedSet.name = updates.name.trim();
    if (updates.phone !== undefined) allowedSet.phone = updates.phone.trim();
    if (updates.gender !== undefined) allowedSet.gender = updates.gender;
    if (updates.dateOfBirth !== undefined) allowedSet.dateOfBirth = updates.dateOfBirth;
    if (updates.address && typeof updates.address === 'object') {
      for (const field of ['line1', 'line2', 'city', 'state', 'postalCode']) {
        if (updates.address[field] !== undefined) {
          allowedSet[`address.${field}`] = updates.address[field].trim();
        }
      }
    }

    if (Object.keys(allowedSet).length === 0) {
      throw AppError.validationFailed(
        { profile: ['Provide at least one editable profile field.'] },
        'No profile fields to update.',
      );
    }

    const updated = await userModel.findOneAndUpdate(
      { _id: userId, role: 'PATIENT', active: true, deletedAt: null },
      { $set: allowedSet },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Account not found.');
    }
    return toSafeAccount(updated, 'PATIENT');
  }

  async function updatePatientAvatar({ userId, file, imageStorage: overrideStorage, requestId }) {
    const existing = await userModel
      .findOne({ _id: userId, role: 'PATIENT', active: true, deletedAt: null })
      .select('_id');
    if (!existing) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Account not found.');
    }

    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw AppError.validationFailed(
        { image: ['A valid JPEG, PNG, or WebP profile photo is required.'] },
        'Profile photo is required.',
      );
    }
    validateImageBuffer(file);

    const activeStorage = overrideStorage ?? storage;
    const uploaded = await activeStorage.upload(file.buffer, { folder: PATIENT_AVATAR_FOLDER });

    let previous;
    try {
      previous = await userModel
        .findOneAndUpdate(
          { _id: userId, role: 'PATIENT', active: true, deletedAt: null },
          {
            $set: {
              profileImage: uploaded.secureUrl,
              profileImagePublicId: uploaded.publicId,
            },
          },
          { returnDocument: 'before' },
        )
        .select('+profileImagePublicId');

      if (!previous) {
        await safeDestroyAsset(uploaded.publicId, requestId, activeStorage);
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Account not found.');
      }
    } catch (err) {
      if (!(err instanceof AppError && err.statusCode === 404)) {
        await safeDestroyAsset(uploaded.publicId, requestId, activeStorage);
      }
      throw err;
    }

    const oldPublicId =
      typeof previous.profileImagePublicId === 'string'
        ? previous.profileImagePublicId.trim()
        : '';
    const hadPreviousImage = Boolean(previous.profileImage || oldPublicId);

    await auditService.recordAuditEvent({
      actorId: userId,
      actorRole: 'PATIENT',
      entityType: 'user',
      entityId: previous._id,
      action: 'PATIENT_AVATAR_UPDATED',
      safeBefore: null,
      safeAfter: { hadPreviousImage },
      requestId,
    });

    if (oldPublicId && oldPublicId !== uploaded.publicId) {
      await safeDestroyAsset(oldPublicId, requestId, activeStorage);
    }

    const updated = await userModel.findOne({
      _id: userId,
      role: 'PATIENT',
      active: true,
      deletedAt: null,
    });
    return toSafeAccount(
      updated ?? { ...previous.toObject(), profileImage: uploaded.secureUrl },
      'PATIENT',
    );
  }

  function getDemoConfig() {
    const enabled = Boolean(config?.demoLoginEnabled);
    return {
      enabled,
      roles: enabled ? [...VALID_ROLES] : [],
    };
  }

  async function loginDemoAccount({ role, requestId }) {
    if (!config?.demoLoginEnabled) {
      throw AppError.forbidden(
        'DEMO_LOGIN_DISABLED',
        'Demo login is disabled on this server.',
      );
    }

    if (!VALID_ROLES.includes(role)) {
      throw AppError.validationFailed(
        { role: ['Role must be PATIENT, DOCTOR, or ADMIN.'] },
        'Invalid demo role.',
      );
    }

    let doc = null;

    if (role === 'ADMIN') {
      const targetEmail =
        typeof config.demoAdminEmail === 'string'
          ? config.demoAdminEmail.trim().toLowerCase()
          : '';
      if (!targetEmail) {
        throw AppError.notFound('DEMO_ACCOUNT_UNAVAILABLE', 'Demo account is unavailable.');
      }
      doc = await userModel
        .findOne({ email: targetEmail, role: 'ADMIN', active: true, deletedAt: null })
        .select('+tokenVersion');
    } else if (role === 'PATIENT') {
      const targetEmail =
        typeof config.demoPatientEmail === 'string'
          ? config.demoPatientEmail.trim().toLowerCase()
          : '';
      if (!targetEmail) {
        throw AppError.notFound('DEMO_ACCOUNT_UNAVAILABLE', 'Demo account is unavailable.');
      }
      doc = await userModel
        .findOne({ email: targetEmail, role: 'PATIENT', active: true, deletedAt: null })
        .select('+tokenVersion');
    } else if (role === 'DOCTOR') {
      const targetEmail =
        typeof config.demoDoctorEmail === 'string'
          ? config.demoDoctorEmail.trim().toLowerCase()
          : '';
      if (targetEmail) {
        // Explicit demo doctor login works even when acceptingBookings is paused (Task 3).
        doc = await doctorModel
          .findOne({ email: targetEmail, active: true, deletedAt: null })
          .select('+tokenVersion');
      } else {
        doc = await doctorModel
          .findOne({
            email: SHARED_DEMO_EMAIL_REGEX,
            active: true,
            acceptingBookings: true,
            deletedAt: null,
          })
          .sort({ createdAt: 1, _id: 1 })
          .select('+tokenVersion');
      }
    }

    if (!doc) {
      throw AppError.notFound('DEMO_ACCOUNT_UNAVAILABLE', 'Demo account is unavailable.');
    }

    const tokenVersion = doc.tokenVersion ?? 1;
    const accessToken = signAccessToken(
      { id: doc._id, role, tokenVersion },
      config,
    );

    await auditService.recordAuditEvent({
      actorId: doc._id,
      actorRole: role,
      entityType: role === 'DOCTOR' ? 'doctor' : 'user',
      entityId: doc._id,
      action: 'DEMO_LOGIN_ISSUED',
      safeBefore: null,
      safeAfter: { role },
      requestId: requestId || 'demo-login',
    });

    return {
      account: toSafeAccount(doc, role),
      accessToken,
      expiresInSeconds: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  return {
    registerPatient,
    loginUser,
    loginDoctor,
    getDemoConfig,
    loginDemoAccount,
    getActiveAccount,
    updatePatientProfile,
    updatePatientAvatar,
  };
}
