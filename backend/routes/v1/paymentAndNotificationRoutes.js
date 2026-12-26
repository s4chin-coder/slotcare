// Responsibility: Declare Express routers for raw-body Razorpay webhooks, payment order creation, and notifications.
// Input/Output: ({ paymentAndNotificationController, authenticate, requireRole }) -> isolated Express Routers.
// Invariant: Webhook router uses express.raw() and must be mounted before express.json(); all non-webhook routes require auth.

import express from 'express';
import { z } from 'zod';
import { validateRequest } from '../../middlewares/auth.js';
import { objectIdSchema, paginationSchema } from '../../validators/common.js';

export const createPaymentOrderBody = z.object({
  appointmentId: objectIdSchema,
});

export const verifyRazorpayCheckoutBody = z.strictObject({
  razorpay_order_id: z
    .string({ error: 'razorpay_order_id is required.' })
    .trim()
    .min(1, { error: 'razorpay_order_id is required.' })
    .max(100, { error: 'razorpay_order_id is too long.' }),
  razorpay_payment_id: z
    .string({ error: 'razorpay_payment_id is required.' })
    .trim()
    .min(1, { error: 'razorpay_payment_id is required.' })
    .max(100, { error: 'razorpay_payment_id is too long.' }),
  razorpay_signature: z
    .string({ error: 'razorpay_signature is required.' })
    .trim()
    .regex(/^[a-f0-9]{64}$/i, { error: 'Invalid payment signature format.' }),
});

export const notificationIdParam = z.object({
  notificationId: objectIdSchema,
});

export function createRazorpayWebhookRouter({ paymentAndNotificationController }) {
  const router = express.Router();

  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '256kb' }),
    paymentAndNotificationController.handleRazorpayWebhook,
  );

  return router;
}

export function createPaymentRoutes({
  paymentAndNotificationController,
  authenticate,
  requireRole,
  paymentLimiter,
}) {
  const router = express.Router();
  const limitMw = paymentLimiter ? [paymentLimiter] : [];

  router.post(
    '/orders',
    authenticate,
    requireRole('PATIENT'),
    validateRequest({ body: createPaymentOrderBody }),
    paymentAndNotificationController.createPaymentOrder,
  );

  router.post(
    '/razorpay/verify',
    ...limitMw,
    authenticate,
    requireRole('PATIENT'),
    validateRequest({ body: verifyRazorpayCheckoutBody }),
    paymentAndNotificationController.verifyRazorpayCheckout,
  );

  return router;
}

export function createNotificationRoutes({ paymentAndNotificationController, authenticate }) {
  const router = express.Router();

  router.get(
    '/',
    authenticate,
    validateRequest({ query: paginationSchema }),
    paymentAndNotificationController.listNotifications,
  );

  router.patch(
    '/:notificationId/read',
    authenticate,
    validateRequest({ params: notificationIdParam }),
    paymentAndNotificationController.markNotificationRead,
  );

  return router;
}
