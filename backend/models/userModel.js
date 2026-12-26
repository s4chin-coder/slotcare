// Responsibility: Persist normalized PATIENT and ADMIN user accounts in a single MongoDB collection.
// Input/Output: Validated account fields -> Mongoose user document with sensitive auth fields hidden by default.
// Invariant: ADMIN and PATIENT share userModel (no adminModel); email is unique/lowercase, and passwordHash/tokenVersion never serialize.

import mongoose from 'mongoose';

const USER_ROLES = ['PATIENT', 'ADMIN'];
const GENDERS = ['NOT_SPECIFIED', 'MALE', 'FEMALE', 'OTHER'];

function stripSensitiveFields(_doc, ret) {
  delete ret.passwordHash;
  delete ret.tokenVersion;
  delete ret.profileImagePublicId;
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

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, default: 'PATIENT', required: true },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    profileImage: { type: String, trim: true, maxlength: 2048, default: '' },
    profileImagePublicId: { type: String, trim: true, maxlength: 256, default: '', select: false },
    address: { type: addressSchema, default: () => ({}) },
    gender: { type: String, enum: GENDERS, default: 'NOT_SPECIFIED' },
    dateOfBirth: { type: Date, default: null },
    active: { type: Boolean, default: true },
    tokenVersion: { type: Number, default: 1, min: 1, select: false },
    deletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { transform: stripSensitiveFields },
    toObject: { transform: stripSensitiveFields },
  },
);

userSchema.index({ active: 1, createdAt: -1 });

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    name: this.name,
    email: this.email,
    role: this.role,
    phone: this.phone,
    profileImage: this.profileImage,
    address: this.address,
    gender: this.gender,
    dateOfBirth: this.dateOfBirth,
    active: this.active,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

const userModel = mongoose.models.user || mongoose.model('user', userSchema);
export default userModel;
