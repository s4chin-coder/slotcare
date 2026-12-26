// Responsibility: Declare versioned /api/v1/doctors routes for public discovery, slots, and authenticated doctor schedule updates.
// Input/Output: ({ doctorController, authenticate, requireRole }) -> Express Router mounted at /api/v1/doctors.
// Invariant: Static /me/schedule route is registered above /:doctorId, and Zod validation precedes every controller handler.

import express from 'express';
import { validateRequest } from '../../middlewares/auth.js';
import {
  doctorIdParam,
  doctorSlotsQuery,
  listDoctorsQuery,
  updateScheduleBody,
} from '../../validators/doctor.js';

export function createDoctorRoutes({ doctorController, authenticate, requireRole }) {
  const router = express.Router();

  router.get('/', validateRequest({ query: listDoctorsQuery }), doctorController.listDoctors);

  router.put(
    '/me/schedule',
    authenticate,
    requireRole('DOCTOR'),
    validateRequest({ body: updateScheduleBody }),
    doctorController.updateMySchedule,
  );

  router.get(
    '/:doctorId',
    validateRequest({ params: doctorIdParam }),
    doctorController.getDoctorPublicProfile,
  );

  router.get(
    '/:doctorId/slots',
    validateRequest({ params: doctorIdParam, query: doctorSlotsQuery }),
    doctorController.getDoctorSlots,
  );

  return router;
}
