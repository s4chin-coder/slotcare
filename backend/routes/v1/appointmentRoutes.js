// Responsibility: Declare versioned /api/v1/appointments routes with RBAC, idempotency, and Zod validation.
// Input/Output: ({ appointmentController, authenticate, requireRole }) -> Express Router mounted at /api/v1/appointments.
// Invariant: Static /mine and /doctor routes sit above /:appointmentId, and booking/reschedule require Idempotency-Key.

import express from 'express';
import { validateRequest } from '../../middlewares/auth.js';
import {
  appointmentIdParam,
  cancelBody,
  createBookingBody,
  listAppointmentsQuery,
  optionalIdempotencyKey,
  requireIdempotencyKey,
  rescheduleBody,
} from '../../validators/appointment.js';

export function createAppointmentRoutes({ appointmentController, authenticate, requireRole }) {
  const router = express.Router();

  router.get(
    '/mine',
    authenticate,
    requireRole('PATIENT'),
    validateRequest({ query: listAppointmentsQuery }),
    appointmentController.listMyAppointments,
  );

  router.get(
    '/doctor',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ query: listAppointmentsQuery }),
    appointmentController.listDoctorAppointments,
  );

  router.post(
    '/',
    authenticate,
    requireRole('PATIENT'),
    requireIdempotencyKey,
    validateRequest({ body: createBookingBody }),
    appointmentController.bookAppointment,
  );

  router.get(
    '/:appointmentId',
    authenticate,
    validateRequest({ params: appointmentIdParam }),
    appointmentController.getAppointmentDetail,
  );

  router.post(
    '/:appointmentId/cancel',
    authenticate,
    requireRole('PATIENT', 'DOCTOR', 'ADMIN'),
    optionalIdempotencyKey,
    validateRequest({ params: appointmentIdParam, body: cancelBody }),
    appointmentController.cancelAppointment,
  );

  router.post(
    '/:appointmentId/reschedule',
    authenticate,
    requireRole('PATIENT'),
    requireIdempotencyKey,
    validateRequest({ params: appointmentIdParam, body: rescheduleBody }),
    appointmentController.rescheduleAppointment,
  );

  return router;
}
