// Responsibility: Enforce single-image memory uploads (<=2 MB) with MIME allow-list and magic-byte verification.
// Input/Output: Multipart HTTP image upload -> req.file buffer annotated with detectedImageFormat, or 422 AppError.
// Invariant: Never writes to disk, never trusts original filenames, and rejects spoofed or oversized payloads.

import multer from 'multer';
import { AppError } from '../utils/appError.js';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function detectMagicFormat(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { format: 'jpg', mime: 'image/jpeg' };
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { format: 'png', mime: 'image/png' };
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { format: 'webp', mime: 'image/webp' };
  }

  return null;
}

export function validateImageBuffer(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw AppError.validationFailed({ image: ['Image file is empty or invalid.'] });
  }

  if (file.buffer.length > MAX_IMAGE_BYTES) {
    throw AppError.validationFailed({ image: ['Image must be 2 MB or smaller.'] });
  }

  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw AppError.validationFailed({ image: ['Only JPEG, PNG, and WebP images are allowed.'] });
  }

  const detected = detectMagicFormat(file.buffer);
  if (!detected || detected.mime !== file.mimetype) {
    throw AppError.validationFailed({
      image: ['Uploaded file content does not match a valid JPEG, PNG, or WebP image.'],
    });
  }

  return detected.format;
}

const multerInstance = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 1,
  },
  fileFilter(_req, file, callback) {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(AppError.validationFailed({ image: ['Only JPEG, PNG, and WebP images are allowed.'] }));
      return;
    }
    callback(null, true);
  },
});

function mapMulterError(err) {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return new AppError({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      publicMessage: 'Image must be 2 MB or smaller.',
      fieldErrors: { image: ['Image must be 2 MB or smaller.'] },
    });
  }
  if (err.code === 'LIMIT_FILE_COUNT') {
    return AppError.badRequest('BAD_REQUEST', 'Only one image may be uploaded at a time.', {
      fieldErrors: { image: ['Only one image may be uploaded at a time.'] },
    });
  }
  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return AppError.badRequest('BAD_REQUEST', 'Unexpected upload field.', {
      fieldErrors: { image: ['Unexpected upload field.'] },
    });
  }
  return AppError.badRequest('BAD_REQUEST', 'Invalid file upload.', {
    fieldErrors: { image: ['Invalid file upload.'] },
    cause: err,
  });
}

export function uploadSingleImage(fieldName = 'image') {
  const middleware = multerInstance.single(fieldName);

  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          next(mapMulterError(err));
          return;
        }
        next(err);
        return;
      }

      if (req.file) {
        try {
          req.file.detectedImageFormat = validateImageBuffer(req.file);
        } catch (validationErr) {
          next(validationErr);
          return;
        }
      }

      next();
    });
  };
}
