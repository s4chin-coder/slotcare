// Responsibility: Declare versioned /api/v1/auth routes with validation, optional auth rate limiting, and Bearer authentication.
// Input/Output: ({ authController, authenticate, authLimiter? }) -> Express Router ready to mount at /api/v1/auth.
// Invariant: Routes contain no business logic and apply Zod validation before entering auth controllers.

import express from 'express';
import { validateRequest } from '../../middlewares/auth.js';
import { uploadSingleImage } from '../../middlewares/multer.js';
import {
  demoLoginBody,
  loginBody,
  registerPatientBody,
  updateProfileBody,
} from '../../validators/auth.js';

export function createAuthRoutes({ authController, authenticate, requireRole, authLimiter }) {
  const router = express.Router();
  const limitMw = authLimiter ? [authLimiter] : [];

  router.post(
    '/register',
    ...limitMw,
    validateRequest({ body: registerPatientBody }),
    authController.registerPatient,
  );

  router.post(
    '/login',
    ...limitMw,
    validateRequest({ body: loginBody }),
    authController.loginPatient,
  );

  router.post(
    '/doctor/login',
    ...limitMw,
    validateRequest({ body: loginBody }),
    authController.loginDoctor,
  );

  router.post(
    '/admin/login',
    ...limitMw,
    validateRequest({ body: loginBody }),
    authController.loginAdmin,
  );

  router.get('/demo-config', authController.getDemoConfig);

  router.post(
    '/demo-login',
    ...limitMw,
    validateRequest({ body: demoLoginBody }),
    authController.demoLogin,
  );

  router.get('/me', authenticate, authController.getMe);

  const patchGuards = requireRole ? [authenticate, requireRole('PATIENT')] : [authenticate];
  router.patch(
    '/me',
    ...patchGuards,
    validateRequest({ body: updateProfileBody }),
    authController.updateMe,
  );

  router.patch(
    '/me/avatar',
    ...patchGuards,
    uploadSingleImage('image'),
    authController.updateMyAvatar,
  );

  return router;
}
