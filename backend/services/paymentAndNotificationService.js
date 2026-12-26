// Responsibility: Manage server-authoritative Razorpay orders, raw-body signed webhook confirmation, and deduplicated notifications.
// Input/Output: Order/webhook/notification commands -> transactional payment/appointment/slot updates and safe DTO projections.
// Invariant: Browser callbacks cannot confirm payments; only signed webhooks matching order/amount/currency/hold confirm bookings.

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Payment from '../models/paymentModel.js';
import Appointment from '../models/appointmentModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Notification from '../models/notificationModel.js';
import {
  createRazorpayClient,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from '../config/razorpay.js';
import { createAuditService } from './auditService.js';
import { AppError } from '../utils/appError.js';

export function toSafePayment(doc) {
  return {
    id: String(doc._id ?? doc.id),
    appointmentId: String(doc.appointmentId),
    provider: doc.provider,
    providerOrderId: doc.providerOrderId,
    providerPaymentId: doc.providerPaymentId ?? null,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    status: doc.status,
    signatureVerifiedAt: doc.signatureVerifiedAt ?? null,
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

export function toSafeNotification(doc) {
  return {
    id: String(doc._id ?? doc.id),
    recipientRole: doc.recipientRole,
    type: doc.type,
    appointmentId: doc.appointmentId ? String(doc.appointmentId) : null,
    waitlistEntryId: doc.waitlistEntryId ? String(doc.waitlistEntryId) : null,
    title: doc.title,
    body: doc.body,
    metadata: doc.metadata ?? null,
    deliveryStatus: doc.deliveryStatus,
    readAt: doc.readAt ?? null,
    createdAt: doc.createdAt ?? null,
  };
}

function attachSession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

function isTransientTransactionError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (typeof err.hasErrorLabel === 'function') {
    return (
      err.hasErrorLabel('TransientTransactionError') ||
      err.hasErrorLabel('UnknownTransactionCommitResult')
    );
  }
  const labels = Array.isArray(err.errorLabels) ? err.errorLabels : [];
  return (
    labels.includes('TransientTransactionError') ||
    labels.includes('UnknownTransactionCommitResult')
  );
}

async function runInTransaction(startSession, fn, maxAttempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const session = await startSession();
    try {
      let output;
      await session.withTransaction(async () => {
        output = await fn(session);
      });
      return output;
    } catch (err) {
      lastError = err;
      if (err instanceof AppError || !isTransientTransactionError(err) || attempt === maxAttempts) {
        throw err;
      }
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
}

const SAFE_SECRET_OR_KEY_PATTERN = /rzp_(?:test|live)_[a-zA-Z0-9]+/gi;
const SAFE_EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function sanitizeProviderString(value, maxLen = 160) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/[\r\n]+/g, ' ')
    .replace(SAFE_SECRET_OR_KEY_PATTERN, '[redacted-key]')
    .replace(SAFE_EMAIL_PATTERN, '[redacted-email]')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

export function extractSafePaymentProviderError(err) {
  const rawStatus = err?.statusCode ?? err?.response?.status ?? null;
  const statusCode =
    typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
      ? rawStatus
      : null;
  const errorObj = err?.error && typeof err.error === 'object' ? err.error : null;

  return {
    statusCode,
    providerCode: sanitizeProviderString(errorObj?.code ?? (typeof err?.code === 'string' ? err.code : null), 64),
    providerDescription: sanitizeProviderString(errorObj?.description, 200),
    providerReason: sanitizeProviderString(errorObj?.reason, 120),
    errorName: sanitizeProviderString(err?.name, 64),
  };
}

export function createPaymentAndNotificationService({
  config,
  razorpayClient = null,
  paymentFetchFn = globalThis.fetch,
  paymentModel = Payment,
  appointmentModel = Appointment,
  slotModel = AvailabilitySlot,
  notificationModel = Notification,
  auditService = createAuditService(),
  logger = null,
  startSession = () => mongoose.startSession(),
  nowFn = () => new Date(),
} = {}) {
  async function createNotification({
    recipientId,
    recipientRole,
    type,
    appointmentId = null,
    title,
    body,
    dedupeKey,
    session = null,
  }) {
    const options = session ? { upsert: true, session } : { upsert: true };
    return notificationModel.updateOne(
      { dedupeKey },
      {
        $setOnInsert: {
          recipientId,
          recipientRole,
          type,
          appointmentId,
          title,
          body,
          dedupeKey,
          deliveryStatus: 'PERSISTED',
          readAt: null,
        },
      },
      options,
    );
  }

  async function createPaymentOrder({ patientId, appointmentId, requestId }) {
    const now = nowFn();

    const appointment = await appointmentModel.findOne({ _id: appointmentId, deletedAt: null });
    if (!appointment) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
    }

    if (String(appointment.patientId) !== String(patientId)) {
      throw AppError.forbidden('FORBIDDEN', 'You do not have permission to pay for this appointment.');
    }

    if (appointment.status !== 'HELD' || appointment.paymentStatus !== 'PENDING') {
      throw AppError.conflict(
        'INVALID_STATE_TRANSITION',
        'Payment order cannot be created for this appointment state.',
      );
    }

    if (!Number.isInteger(appointment.feeMinor) || appointment.feeMinor <= 0) {
      throw AppError.validationFailed(
        { feeMinor: ['Appointment does not require an online payment.'] },
        'Appointment does not require an online payment.',
      );
    }

    const activeSlot = await slotModel.findOne({
      _id: appointment.slotId,
      appointmentId: appointment._id,
      status: 'HELD',
      holdExpiresAt: { $gt: now },
    });
    if (!activeSlot) {
      throw AppError.conflict(
        'SLOT_UNAVAILABLE',
        'The hold on this slot has expired. Please select a slot again.',
      );
    }

    const existingPayment = await paymentModel.findOne({
      appointmentId: appointment._id,
      status: 'CREATED',
      provider: 'RAZORPAY',
    });
    if (existingPayment) {
      return {
        payment: toSafePayment(existingPayment),
        order: {
          id: existingPayment.providerOrderId,
          amountMinor: existingPayment.amountMinor,
          currency: existingPayment.currency,
        },
        keyId: config.RAZORPAY_KEY_ID,
        reused: true,
      };
    }

    const client = razorpayClient || createRazorpayClient(config);
    let order;
    try {
      order = await client.orders.create({
        amount: appointment.feeMinor,
        currency: appointment.currency,
        receipt: `appt_${String(appointment._id).slice(-12)}`,
        notes: { appointmentId: String(appointment._id) },
      });
    } catch (err) {
      logger?.error?.(
        {
          appointmentId: String(appointment._id),
          requestId,
          ...extractSafePaymentProviderError(err),
        },
        'razorpay order creation failed',
      );
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        publicMessage: 'Payment provider is temporarily unavailable. Please try again shortly.',
        cause: err,
      });
    }

    if (!order || typeof order.id !== 'string' || order.id.trim().length === 0) {
      logger?.error?.(
        {
          appointmentId: String(appointment._id),
          requestId,
          statusCode: null,
          providerCode: null,
          providerDescription: 'Missing order id in provider response',
          providerReason: null,
          errorName: 'InvalidOrderResponse',
        },
        'razorpay order creation failed',
      );
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        publicMessage: 'Payment provider is temporarily unavailable. Please try again shortly.',
      });
    }

    const createdList = await paymentModel.create([
      {
        appointmentId: appointment._id,
        patientId: appointment.patientId,
        provider: 'RAZORPAY',
        providerOrderId: order.id,
        providerPaymentId: null,
        providerEventId: null,
        amountMinor: appointment.feeMinor,
        currency: appointment.currency,
        status: 'CREATED',
        signatureVerifiedAt: null,
        rawEventHash: null,
      },
    ]);
    const payment = Array.isArray(createdList) ? createdList[0] : createdList;

    await auditService.recordAuditEvent({
      actorId: patientId,
      actorRole: 'PATIENT',
      entityType: 'payment',
      entityId: payment._id,
      action: 'PAYMENT_ORDER_CREATED',
      safeBefore: null,
      safeAfter: {
        status: 'CREATED',
        amountMinor: appointment.feeMinor,
        currency: appointment.currency,
      },
      requestId,
    });

    return {
      payment: toSafePayment(payment),
      order: {
        id: order.id,
        amountMinor: appointment.feeMinor,
        currency: appointment.currency,
      },
      keyId: config.RAZORPAY_KEY_ID,
      reused: false,
    };
  }

  async function recordPaymentFailureTx({
    session,
    now,
    payment,
    paymentId,
    eventId = null,
    rawEventHash = null,
    requestId,
    verificationSource,
    dedupeKey,
  }) {
    const setFields = {
      status: 'FAILED',
      providerPaymentId: paymentId,
      signatureVerifiedAt: now,
    };
    if (eventId !== null) setFields.providerEventId = eventId;
    if (rawEventHash !== null) setFields.rawEventHash = rawEventHash;

    const failedPayment = await paymentModel.findOneAndUpdate(
      { _id: payment._id, status: 'CREATED' },
      { $set: setFields },
      { returnDocument: 'after', session },
    );

    if (!failedPayment) {
      return { status: 'deduplicated', deduplicated: true, appointmentConfirmed: false };
    }

    await auditService.recordAuditEvent(
      {
        actorId: verificationSource === 'CHECKOUT_VERIFY_API' ? payment.patientId : null,
        actorRole: verificationSource === 'CHECKOUT_VERIFY_API' ? 'PATIENT' : 'SYSTEM',
        entityType: 'payment',
        entityId: payment._id,
        action: 'PAYMENT_FAILED',
        safeBefore: { status: payment.status },
        safeAfter: { status: 'FAILED', verificationSource },
        requestId,
      },
      { session },
    );

    await createNotification({
      recipientId: payment.patientId,
      recipientRole: 'PATIENT',
      type: 'PAYMENT_FAILED',
      appointmentId: payment.appointmentId,
      title: 'Payment failed',
      body: 'Your payment attempt could not be completed. Please retry while your hold is active.',
      dedupeKey,
      session,
    });

    return {
      status: 'payment_failed',
      deduplicated: false,
      appointmentConfirmed: false,
    };
  }

  async function confirmCapturedPaymentTx({
    session,
    now,
    payment,
    paymentId,
    eventId = null,
    rawEventHash = null,
    requestId,
    verificationSource,
  }) {
    if (payment.status === 'CAPTURED') {
      return {
        status: verificationSource === 'CHECKOUT_VERIFY_API' ? 'confirmed' : 'deduplicated',
        deduplicated: true,
        appointmentConfirmed: true,
        appointmentId: String(payment.appointmentId),
        paymentStatus: 'PAID',
        appointmentStatus: 'CONFIRMED',
      };
    }

    const appointment = await attachSession(
      appointmentModel.findOne({ _id: payment.appointmentId, deletedAt: null }),
      session,
    );
    if (!appointment) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Appointment not found.');
    }

    const heldSlot = await attachSession(
      slotModel.findOne({
        _id: appointment.slotId,
        appointmentId: appointment._id,
        status: 'HELD',
        holdExpiresAt: { $gt: now },
      }),
      session,
    );

    const paymentUpdateSet = {
      providerPaymentId: paymentId,
      signatureVerifiedAt: now,
    };
    if (eventId !== null) paymentUpdateSet.providerEventId = eventId;
    if (rawEventHash !== null) paymentUpdateSet.rawEventHash = rawEventHash;

    if (appointment.status !== 'HELD' || appointment.paymentStatus !== 'PENDING' || !heldSlot) {
      const refundPending = await paymentModel.findOneAndUpdate(
        { _id: payment._id, status: { $in: ['CREATED', 'FAILED'] } },
        {
          $set: {
            ...paymentUpdateSet,
            status: 'REFUND_PENDING',
          },
        },
        { returnDocument: 'after', session },
      );

      if (!refundPending) {
        return {
          status: 'deduplicated',
          deduplicated: true,
          appointmentConfirmed: false,
          appointmentId: String(appointment._id),
          paymentStatus: payment.status,
          appointmentStatus: appointment.status,
        };
      }

      await auditService.recordAuditEvent(
        {
          actorId: verificationSource === 'CHECKOUT_VERIFY_API' ? payment.patientId : null,
          actorRole: verificationSource === 'CHECKOUT_VERIFY_API' ? 'PATIENT' : 'SYSTEM',
          entityType: 'payment',
          entityId: payment._id,
          action:
            verificationSource === 'CHECKOUT_VERIFY_API'
              ? 'CHECKOUT_PAYMENT_AFTER_EXPIRY'
              : 'WEBHOOK_PAYMENT_AFTER_EXPIRY',
          safeBefore: { status: payment.status },
          safeAfter: { status: 'REFUND_PENDING', verificationSource },
          requestId,
        },
        { session },
      );

      await createNotification({
        recipientId: payment.patientId,
        recipientRole: 'PATIENT',
        type: 'PAYMENT_REFUND_PENDING',
        appointmentId: appointment._id,
        title: 'Payment received after hold expired',
        body: 'Your slot hold expired before payment arrived. A refund review has been queued.',
        dedupeKey: `late_payment:${payment._id}`,
        session,
      });

      return {
        status: 'late_payment_refund_pending',
        deduplicated: false,
        appointmentConfirmed: false,
        appointmentId: String(appointment._id),
        paymentStatus: 'REFUND_PENDING',
        appointmentStatus: appointment.status,
      };
    }

    const capturedPayment = await paymentModel.findOneAndUpdate(
      { _id: payment._id, status: { $in: ['CREATED', 'FAILED'] } },
      {
        $set: {
          ...paymentUpdateSet,
          status: 'CAPTURED',
        },
      },
      { returnDocument: 'after', session },
    );

    if (!capturedPayment) {
      return {
        status: verificationSource === 'CHECKOUT_VERIFY_API' ? 'confirmed' : 'deduplicated',
        deduplicated: true,
        appointmentConfirmed: true,
        appointmentId: String(appointment._id),
        paymentStatus: 'PAID',
        appointmentStatus: 'CONFIRMED',
      };
    }

    const confirmedAppointment = await appointmentModel.findOneAndUpdate(
      {
        _id: appointment._id,
        status: 'HELD',
        paymentStatus: 'PENDING',
        statusVersion: appointment.statusVersion,
      },
      {
        $set: {
          status: 'CONFIRMED',
          paymentStatus: 'PAID',
        },
        $inc: { statusVersion: 1 },
      },
      { returnDocument: 'after', session },
    );

    if (!confirmedAppointment) {
      throw AppError.conflict(
        'INVALID_STATE_TRANSITION',
        'Appointment cannot be confirmed in its current state.',
      );
    }

    const slotResult = await slotModel.updateOne(
      {
        _id: appointment.slotId,
        appointmentId: appointment._id,
        status: 'HELD',
      },
      {
        $set: {
          status: 'BOOKED',
          heldByPatientId: null,
          holdExpiresAt: null,
        },
      },
      { session },
    );

    if ((slotResult?.matchedCount ?? 0) === 0) {
      throw AppError.conflict('SLOT_UNAVAILABLE', 'Slot ownership check failed.');
    }

    await auditService.recordAuditEvent(
      {
        actorId: verificationSource === 'CHECKOUT_VERIFY_API' ? payment.patientId : null,
        actorRole: verificationSource === 'CHECKOUT_VERIFY_API' ? 'PATIENT' : 'SYSTEM',
        entityType: 'appointment',
        entityId: appointment._id,
        action: 'APPOINTMENT_CONFIRMED',
        safeBefore: { status: 'HELD', paymentStatus: 'PENDING' },
        safeAfter: { status: 'CONFIRMED', paymentStatus: 'PAID', verificationSource },
        requestId,
      },
      { session },
    );

    await createNotification({
      recipientId: payment.patientId,
      recipientRole: 'PATIENT',
      type: 'APPOINTMENT_CONFIRMED',
      appointmentId: appointment._id,
      title: 'Appointment confirmed',
      body: 'Your payment has been verified and your appointment slot is now confirmed.',
      dedupeKey: `appt_confirmed:${appointment._id}`,
      session,
    });

    return {
      status: 'confirmed',
      deduplicated: false,
      appointmentConfirmed: true,
      appointmentId: String(appointment._id),
      paymentStatus: 'PAID',
      appointmentStatus: 'CONFIRMED',
    };
  }

  async function fetchRazorpayPaymentById(paymentId, requestId) {
    const keyId = typeof config?.RAZORPAY_KEY_ID === 'string' ? config.RAZORPAY_KEY_ID.trim() : '';
    const keySecret =
      typeof config?.RAZORPAY_KEY_SECRET === 'string' ? config.RAZORPAY_KEY_SECRET.trim() : '';
    if (!keyId || !keySecret) {
      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Payment verification service is not configured.',
      );
    }

    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
    const url = `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`;

    let response;
    try {
      response = await paymentFetchFn(url, {
        method: 'GET',
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      logger?.error?.(
        { requestId, ...extractSafePaymentProviderError(err) },
        'razorpay payment fetch failed',
      );
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        publicMessage: 'Payment provider verification is temporarily unavailable. Please try again shortly.',
        cause: err,
      });
    }

    if (!response.ok) {
      let providerErr = null;
      try {
        providerErr = await response.json();
      } catch {
        providerErr = null;
      }
      logger?.error?.(
        {
          requestId,
          ...extractSafePaymentProviderError({
            statusCode: response.status,
            error: providerErr?.error ?? null,
            name: 'RazorpayHttpError',
          }),
        },
        'razorpay payment fetch returned error status',
      );
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        publicMessage: 'Payment provider verification is temporarily unavailable. Please try again shortly.',
      });
    }

    try {
      return await response.json();
    } catch (err) {
      logger?.error?.(
        { requestId, ...extractSafePaymentProviderError(err) },
        'razorpay payment fetch returned invalid json',
      );
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        publicMessage: 'Payment provider verification is temporarily unavailable. Please try again shortly.',
        cause: err,
      });
    }
  }

  async function verifyRazorpayCheckoutPayment({
    patientId,
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
    requestId,
  }) {
    const payment = await paymentModel.findOne({
      providerOrderId: orderId,
      provider: 'RAZORPAY',
    });

    if (!payment || String(payment.patientId) !== String(patientId)) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Payment order not found.');
    }

    const appointment = await appointmentModel.findOne({
      _id: payment.appointmentId,
      patientId,
      deletedAt: null,
    });
    if (!appointment) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Payment order not found.');
    }

    // Idempotent shortcut when webhook or prior verify already captured this payment.
    if (payment.status === 'CAPTURED') {
      if (payment.providerPaymentId && payment.providerPaymentId !== paymentId) {
        throw AppError.conflict(
          'PAYMENT_VERIFICATION_MISMATCH',
          'Payment details do not match this appointment order.',
        );
      }
      return {
        httpStatus: 200,
        data: {
          status: 'confirmed',
          deduplicated: true,
          appointmentConfirmed: true,
          appointmentId: String(appointment._id),
          paymentStatus: appointment.paymentStatus,
          appointmentStatus: appointment.status,
        },
      };
    }

    if (payment.status === 'REFUND_PENDING' && payment.providerPaymentId === paymentId) {
      return {
        httpStatus: 200,
        data: {
          status: 'late_payment_refund_pending',
          deduplicated: true,
          appointmentConfirmed: false,
          appointmentId: String(appointment._id),
          paymentStatus: 'REFUND_PENDING',
          appointmentStatus: appointment.status,
        },
      };
    }

    // Check 1: Constant-time HMAC-SHA256 Checkout signature verification
    const signatureOk = verifyCheckoutSignature({
      orderId,
      paymentId,
      signature,
      keySecret: config?.RAZORPAY_KEY_SECRET,
    });
    if (!signatureOk) {
      await auditService.recordAuditEvent({
        actorId: patientId,
        actorRole: 'PATIENT',
        entityType: 'payment',
        entityId: payment._id,
        action: 'CHECKOUT_VERIFY_INVALID_SIGNATURE',
        safeBefore: { status: payment.status },
        safeAfter: { verificationSource: 'CHECKOUT_VERIFY_API' },
        requestId,
      });
      throw AppError.badRequest(
        'INVALID_PAYMENT_SIGNATURE',
        'Payment signature verification failed.',
      );
    }

    // Check 2: Server-to-server Razorpay payment fetch
    const providerPayment = await fetchRazorpayPaymentById(paymentId, requestId);

    const providerOrderId =
      typeof providerPayment?.order_id === 'string' ? providerPayment.order_id.trim() : '';
    const providerAmount = Number(providerPayment?.amount);
    const providerCurrency =
      typeof providerPayment?.currency === 'string'
        ? providerPayment.currency.trim().toUpperCase()
        : '';
    const expectedCurrency = String(payment.currency || '').trim().toUpperCase();

    if (
      providerOrderId !== orderId ||
      !Number.isInteger(providerAmount) ||
      providerAmount !== payment.amountMinor ||
      providerCurrency !== expectedCurrency
    ) {
      throw AppError.conflict(
        'PAYMENT_VERIFICATION_MISMATCH',
        'Payment details do not match this appointment order.',
      );
    }

    const providerStatus =
      typeof providerPayment?.status === 'string'
        ? providerPayment.status.trim().toLowerCase()
        : '';

    if (providerStatus === 'captured') {
      const data = await runInTransaction(startSession, (session) =>
        confirmCapturedPaymentTx({
          session,
          now: nowFn(),
          payment,
          paymentId,
          eventId: null,
          rawEventHash: null,
          requestId,
          verificationSource: 'CHECKOUT_VERIFY_API',
        }),
      );
      return { httpStatus: 200, data };
    }

    if (providerStatus === 'failed') {
      await runInTransaction(startSession, (session) =>
        recordPaymentFailureTx({
          session,
          now: nowFn(),
          payment,
          paymentId,
          eventId: null,
          rawEventHash: null,
          requestId,
          verificationSource: 'CHECKOUT_VERIFY_API',
          dedupeKey: `payment_failed_verify:${paymentId}`,
        }),
      );
      throw AppError.badRequest(
        'PAYMENT_FAILED',
        'Payment was marked failed by the provider. Please retry while your hold is active.',
      );
    }

    // 'authorized' or any non-captured transitional status: do NOT mark PAID.
    return {
      httpStatus: 202,
      data: {
        status: 'pending_capture',
        deduplicated: false,
        appointmentConfirmed: false,
        appointmentId: String(appointment._id),
        paymentStatus: appointment.paymentStatus,
        appointmentStatus: appointment.status,
      },
    };
  }

  async function processVerifiedWebhook({ rawBodyBuffer, signatureHeader, eventId, requestId }) {
    const signatureOk = verifyWebhookSignature(
      rawBodyBuffer,
      signatureHeader,
      config.RAZORPAY_WEBHOOK_SECRET,
    );
    if (!signatureOk) {
      throw AppError.unauthorized('INVALID_SIGNATURE', 'Webhook signature verification failed.');
    }

    const normalizedEventId = typeof eventId === 'string' ? eventId.trim() : '';
    if (normalizedEventId.length < 4 || normalizedEventId.length > 128) {
      throw AppError.badRequest('BAD_REQUEST', 'Missing or invalid webhook event id.');
    }

    const rawEventHash = crypto.createHash('sha256').update(rawBodyBuffer).digest('hex');

    let parsed;
    try {
      parsed = JSON.parse(rawBodyBuffer.toString('utf8'));
    } catch (err) {
      throw AppError.badRequest('BAD_REQUEST', 'Invalid webhook JSON payload.', { cause: err });
    }

    const eventType = typeof parsed?.event === 'string' ? parsed.event : '';
    if (eventType !== 'payment.captured' && eventType !== 'payment.failed') {
      return {
        status: 'ignored',
        event: eventType || 'unknown',
        deduplicated: false,
      };
    }

    const entity = parsed?.payload?.payment?.entity;
    const orderId = entity?.order_id;
    const paymentId = entity?.id;
    const amount = entity?.amount;
    const currency = entity?.currency;

    if (
      typeof orderId !== 'string' ||
      orderId.trim().length === 0 ||
      typeof paymentId !== 'string' ||
      paymentId.trim().length === 0 ||
      !Number.isInteger(amount) ||
      amount < 0 ||
      typeof currency !== 'string' ||
      currency.trim().length === 0
    ) {
      throw AppError.badRequest('BAD_REQUEST', 'Malformed webhook payment payload.');
    }

    return runInTransaction(startSession, async (session) => {
      const now = nowFn();

      const existingEvent = await attachSession(
        paymentModel.findOne({ providerEventId: normalizedEventId }),
        session,
      );
      if (existingEvent) {
        return {
          status: 'deduplicated',
          deduplicated: true,
          eventId: normalizedEventId,
        };
      }

      const payment = await attachSession(
        paymentModel.findOne({ providerOrderId: orderId, provider: 'RAZORPAY' }),
        session,
      );
      if (!payment) {
        throw AppError.notFound('RESOURCE_NOT_FOUND', 'Payment order not found.');
      }

      if (amount !== payment.amountMinor || currency !== payment.currency) {
        throw AppError.conflict(
          'PAYMENT_MISMATCH',
          'Payment amount or currency does not match order.',
        );
      }

      if (eventType === 'payment.failed') {
        return recordPaymentFailureTx({
          session,
          now,
          payment,
          paymentId,
          eventId: normalizedEventId,
          rawEventHash,
          requestId,
          verificationSource: 'WEBHOOK',
          dedupeKey: `payment_failed:${normalizedEventId}`,
        });
      }

      return confirmCapturedPaymentTx({
        session,
        now,
        payment,
        paymentId,
        eventId: normalizedEventId,
        rawEventHash,
        requestId,
        verificationSource: 'WEBHOOK',
      });
    });
  }

  async function listMyNotifications({ recipientId, recipientRole, page = 1, limit = 20 }) {
    const baseFilter = { recipientId, recipientRole };
    const skip = (page - 1) * limit;

    const [docs, total, unreadCount] = await Promise.all([
      notificationModel.find(baseFilter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      notificationModel.countDocuments(baseFilter),
      notificationModel.countDocuments({ ...baseFilter, readAt: null }),
    ]);

    return {
      items: docs.map(toSafeNotification),
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async function markNotificationRead({ recipientId, recipientRole, notificationId }) {
    const now = nowFn();
    const updated = await notificationModel.findOneAndUpdate(
      { _id: notificationId, recipientId, recipientRole },
      { $set: { deliveryStatus: 'READ', readAt: now } },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Notification not found.');
    }

    return toSafeNotification(updated);
  }

  return {
    createNotification,
    createPaymentOrder,
    verifyRazorpayCheckoutPayment,
    processVerifiedWebhook,
    listMyNotifications,
    markNotificationRead,
  };
}
