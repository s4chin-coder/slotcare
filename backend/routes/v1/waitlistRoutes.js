// Responsibility: Declare PATIENT-only /api/v1/waitlist routes with RBAC, Idempotency-Key, and Zod v4 validation.
// Input/Output: ({ waitlistController, authenticate, requireRole }) -> Express Router mounted at /api/v1/waitlist.
// Invariant: Static /me sits above /:entryId; claim requires Idempotency-Key before entering the controller.

import express from 'express';
import { validateRequest } from '../../middlewares/auth.js';
import { requireIdempotencyKey } from '../../validators/appointment.js';
import {
  joinWaitlistBody,
  listWaitlistQuery,
  waitlistEntryIdParam,
} from '../../validators/waitlist.js';

export function createWaitlistRoutes({ waitlistController, authenticate, requireRole }) {
  const router = express.Router();

  router.use(authenticate, requireRole('PATIENT'));

  router.post(
    '/',
    validateRequest({ body: joinWaitlistBody }),
    waitlistController.joinWaitlist,
  );

  router.get(
    '/me',
    validateRequest({ query: listWaitlistQuery }),
    waitlistController.listMyWaitlist,
  );

  router.delete(
    '/:entryId',
    validateRequest({ params: waitlistEntryIdParam }),
    waitlistController.leaveWaitlist,
  );

  router.post(
    '/:entryId/claim',
    requireIdempotencyKey,
    validateRequest({ params: waitlistEntryIdParam }),
    waitlistController.claimWaitlistOffer,
  );

  return router;
}
