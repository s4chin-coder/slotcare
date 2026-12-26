// Responsibility: Declare Admin-only /api/v1/clinic/admin/doctors routes with auth, RBAC, Multer image upload, and Zod v4 validation.
// Input/Output: ({ adminDoctorController, authenticate, requireRole }) -> Express Router mounted at /api/v1/clinic/admin/doctors.
// Invariant: Every route enforces ADMIN role, validates multipart image magic bytes before Zod parsing, and rejects privileged fields.

import express from 'express';
import { validateRequest } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/multer.js';
import {
  adminDoctorIdParam,
  createDoctorBody,
  deleteDoctorBody,
  listAdminDoctorsQuery,
  normalizeDoctorMultipartBody,
  updateDoctorAvailabilityBody,
  updateDoctorBody,
} from '../../validators/adminDoctor.js';

export function createAdminDoctorRoutes({ adminDoctorController, authenticate, requireRole }) {
  const router = express.Router();

  router.use(authenticate, requireRole('ADMIN'));

  router.get(
    '/',
    validateRequest({ query: listAdminDoctorsQuery }),
    adminDoctorController.listAdminDoctors,
  );

  router.post(
    '/',
    uploadSingleImage('image'),
    normalizeDoctorMultipartBody,
    validateRequest({ body: createDoctorBody }),
    adminDoctorController.createDoctor,
  );

  router.patch(
    '/:doctorId/availability',
    validateRequest({ params: adminDoctorIdParam, body: updateDoctorAvailabilityBody }),
    adminDoctorController.setDoctorAvailability,
  );

  router.patch(
    '/:doctorId',
    validateRequest({ params: adminDoctorIdParam }),
    uploadSingleImage('image'),
    normalizeDoctorMultipartBody,
    validateRequest({ body: updateDoctorBody }),
    adminDoctorController.updateDoctor,
  );

  router.delete(
    '/:doctorId',
    validateRequest({ params: adminDoctorIdParam, body: deleteDoctorBody }),
    adminDoctorController.softDeleteDoctor,
  );

  return router;
}
