// Responsibility: Handle HTTP requests for Razorpay payment orders, raw-body webhooks, and recipient-scoped notifications.
// Input/Output: Validated request bodies/params/raw Buffer -> 200/201 JSON envelopes; errors propagate to error middleware.
// Invariant: Zero browser-callback payment confirmations and zero logging of secrets, signatures, or raw webhook payloads.

import { AppError } from '../utils/appError.js';

// HTTP contract:
// - createPaymentOrder: 201 Created | 200 OK (reused order) | 403 / 404 / 409 / 422 / 502
// - verifyRazorpayCheckout: 200 OK (confirmed/deduplicated/late_payment_refund_pending) | 202 Accepted (pending_capture) | 400 / 401 / 403 / 404 / 409 / 422 / 502
// - handleRazorpayWebhook: 200 OK (confirmed/deduplicated/ignored/late_payment_refund_pending) | 400 / 401 / 404 / 409
// - listNotifications: 200 OK | 401 / 422
// - markNotificationRead: 200 OK | 401 / 404 / 422
export function createPaymentAndNotificationController({ paymentAndNotificationService }) {
  async function createPaymentOrder(req, res) {
    const { appointmentId } = req.validated.body;
    const result = await paymentAndNotificationService.createPaymentOrder({
      patientId: req.auth.userId,
      appointmentId,
      requestId: req.id,
    });

    const statusCode = result.reused === true ? 200 : 201;
    res.status(statusCode).json({
      data: result,
      requestId: req.id,
    });
  }

  async function handleRazorpayWebhook(req, res) {
    if (!Buffer.isBuffer(req.body)) {
      throw AppError.badRequest('BAD_REQUEST', 'Raw JSON webhook body is required.');
    }

    const signatureHeader = req.get('x-razorpay-signature');
    const eventId = req.get('x-razorpay-event-id');

    const result = await paymentAndNotificationService.processVerifiedWebhook({
      rawBodyBuffer: req.body,
      signatureHeader,
      eventId,
      requestId: req.id,
    });

    res.status(200).json({
      data: result,
      requestId: req.id,
    });
  }

  async function listNotifications(req, res) {
    const { page, limit } = req.validated.query;
    const result = await paymentAndNotificationService.listMyNotifications({
      recipientId: req.auth.userId,
      recipientRole: req.auth.role,
      page,
      limit,
    });

    res.status(200).json({
      data: result,
      requestId: req.id,
    });
  }

  async function markNotificationRead(req, res) {
    const { notificationId } = req.validated.params;
    const notification = await paymentAndNotificationService.markNotificationRead({
      recipientId: req.auth.userId,
      recipientRole: req.auth.role,
      notificationId,
    });

    res.status(200).json({
      data: { notification },
      requestId: req.id,
    });
  }

  async function verifyRazorpayCheckout(req, res) {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.validated.body;
    const result = await paymentAndNotificationService.verifyRazorpayCheckoutPayment({
      patientId: req.auth.userId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      requestId: req.id,
    });

    res.status(result.httpStatus).json({
      data: result.data,
      requestId: req.id,
    });
  }

  return {
    createPaymentOrder,
    verifyRazorpayCheckout,
    handleRazorpayWebhook,
    listNotifications,
    markNotificationRead,
  };
}
