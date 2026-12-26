// Responsibility: Configure Cloudinary safely and stream sanitized image buffers with UUID names and size transformations.
// Input/Output: Config/buffer -> { publicId, secureUrl, format, bytes } or { destroyed }; throws safe errors on failure.
// Invariant: Missing credential errors list variable names only, original filenames are never used, and raw provider errors never leak.

import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { AppError } from '../utils/appError.js';

const SAFE_FOLDER_REGEX = /^[a-z0-9/_-]{1,64}$/i;
const REQUIRED_CLOUDINARY_KEYS = [
  'CLOUDINARY_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_SECRET_KEY',
];

export function configureCloudinary(config = {}) {
  const missing = REQUIRED_CLOUDINARY_KEYS.filter(
    (key) => typeof config[key] !== 'string' || config[key].trim().length === 0,
  );

  if (missing.length > 0) {
    throw new Error(`Missing Cloudinary configuration: ${missing.join(', ')}`);
  }

  cloudinary.config({
    cloud_name: config.CLOUDINARY_NAME.trim(),
    api_key: config.CLOUDINARY_API_KEY.trim(),
    api_secret: config.CLOUDINARY_SECRET_KEY.trim(),
    secure: true,
  });

  return cloudinary;
}

export async function uploadSanitizedImage(
  buffer,
  { folder = 'slotcare/avatars', client = cloudinary } = {},
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw AppError.validationFailed({ image: ['Image buffer is required.'] });
  }

  if (typeof folder !== 'string' || !SAFE_FOLDER_REGEX.test(folder) || folder.includes('..')) {
    throw AppError.badRequest('BAD_REQUEST', 'Invalid upload folder.');
  }

  const uploadOptions = {
    resource_type: 'image',
    folder,
    public_id: crypto.randomUUID(),
    allowed_formats: ['jpg', 'png', 'webp'],
    overwrite: false,
    transformation: [
      {
        width: 512,
        height: 512,
        crop: 'limit',
        fetch_format: 'auto',
        quality: 'auto',
      },
    ],
  };

  return new Promise((resolve, reject) => {
    const stream = client.uploader.upload_stream(uploadOptions, (err, result) => {
      if (err || !result) {
        reject(
          AppError.serviceUnavailable(
            'SERVICE_UNAVAILABLE',
            'Image upload service is temporarily unavailable.',
            err ? { cause: err } : {},
          ),
        );
        return;
      }

      resolve({
        publicId: result.public_id,
        secureUrl: result.secure_url,
        format: result.format,
        bytes: result.bytes,
      });
    });

    stream.end(buffer);
  });
}

export async function destroyImage(publicId, { client = cloudinary } = {}) {
  if (typeof publicId !== 'string' || publicId.trim().length === 0) {
    return { destroyed: false };
  }

  try {
    const result = await client.uploader.destroy(publicId.trim(), { resource_type: 'image' });
    return { destroyed: result?.result === 'ok' };
  } catch {
    return { destroyed: false };
  }
}
