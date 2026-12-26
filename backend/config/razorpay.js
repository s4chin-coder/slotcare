// Responsibility: Construct configured Razorpay API clients and perform timing-safe HMAC-SHA256 webhook verification.
// Input/Output: Config/raw body Buffer/signature header -> Razorpay client instance or strict boolean verification result.
// Invariant: Missing credential errors list variable names only, and signature comparison never leaks secrets or throws on bad input.

import crypto from 'node:crypto';
import Razorpay from 'razorpay';

const HEX_SHA256_REGEX = /^[a-f0-9]{64}$/i;
const REQUIRED_RAZORPAY_KEYS = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'];

export function createRazorpayClient(config = {}) {
  const missing = REQUIRED_RAZORPAY_KEYS.filter(
    (key) => typeof config[key] !== 'string' || config[key].trim().length === 0,
  );

  if (missing.length > 0) {
    throw new Error(`Missing Razorpay configuration: ${missing.join(', ')}`);
  }

  return new Razorpay({
    key_id: config.RAZORPAY_KEY_ID.trim(),
    key_secret: config.RAZORPAY_KEY_SECRET.trim(),
  });
}

export function verifyWebhookSignature(rawBodyBuffer, signatureHeader, webhookSecret) {
  if (!Buffer.isBuffer(rawBodyBuffer)) {
    return false;
  }
  if (typeof webhookSecret !== 'string' || webhookSecret.length === 0) {
    return false;
  }
  if (typeof signatureHeader !== 'string' || !HEX_SHA256_REGEX.test(signatureHeader)) {
    return false;
  }

  try {
    const expectedHex = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBodyBuffer)
      .digest('hex');

    const expectedBytes = Buffer.from(expectedHex, 'hex');
    const providedBytes = Buffer.from(signatureHeader, 'hex');

    if (expectedBytes.length !== providedBytes.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBytes, providedBytes);
  } catch {
    return false;
  }
}

export function verifyCheckoutSignature({ orderId, paymentId, signature, keySecret }) {
  if (
    typeof orderId !== 'string' ||
    orderId.length === 0 ||
    typeof paymentId !== 'string' ||
    paymentId.length === 0 ||
    typeof keySecret !== 'string' ||
    keySecret.length === 0
  ) {
    return false;
  }
  if (typeof signature !== 'string' || !HEX_SHA256_REGEX.test(signature)) {
    return false;
  }

  try {
    const expectedHex = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    const expectedBytes = Buffer.from(expectedHex, 'hex');
    const providedBytes = Buffer.from(signature, 'hex');

    if (expectedBytes.length !== providedBytes.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBytes, providedBytes);
  } catch {
    return false;
  }
}
