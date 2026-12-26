// Responsibility: Sweep expired HELD slots and cancel their unpaid HELD appointments in bounded per-slot transactions.
// Input/Output: ({ now, batchSize, requestId, models, auditService, startSession }) -> { scanned, releasedSlots, cancelledAppointments, skipped, failed }.
// Invariant: Conditional slot reclaim and non-PAID appointment guard prevent cancelling confirmed bookings; one failure never aborts the batch.

// NON-AUTHORITATIVE CLEANUP ONLY:
// This job exists purely for operational tidiness and UI freshness. Booking correctness does NOT depend on it:
// Phase 8's conditional AvailabilitySlot.findOneAndUpdate (matching status: 'AVAILABLE' OR status: 'HELD' with
// holdExpiresAt <= now) reclaims expired holds atomically even if a free-tier Render worker sleeps or misses runs.

import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Appointment from '../models/appointmentModel.js';
import { createAuditService } from '../services/auditService.js';
import { createWaitlistService } from '../services/waitlistService.js';

export async function releaseExpiredHolds({
  now = new Date(),
  batchSize = 100,
  requestId = 'system-hold-cleanup',
  slotModel = AvailabilitySlot,
  appointmentModel = Appointment,
  auditService = createAuditService(),
  waitlistService = null,
  offerTtlMinutes = 30,
  startSession = () => mongoose.startSession(),
} = {}) {
  const activeWaitlistService =
    waitlistService ??
    createWaitlistService({
      slotModel,
      appointmentModel,
      auditService,
      defaultOfferTtlMinutes: offerTtlMinutes,
      startSession,
    });

  const candidates = await slotModel
    .find({ status: 'HELD', holdExpiresAt: { $lte: now } })
    .sort({ holdExpiresAt: 1 })
    .limit(batchSize);

  const summary = {
    scanned: candidates.length,
    releasedSlots: 0,
    offeredSlots: 0,
    cancelledAppointments: 0,
    skipped: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    let session = null;
    let released = false;
    let offered = false;
    let cancelled = false;

    try {
      session = await startSession();

      await session.withTransaction(async () => {
        released = false;
        offered = false;
        cancelled = false;

        // Re-read & guard inside transaction without flipping status to AVAILABLE first.
        const lockedSlot = await slotModel
          .findOne({
            _id: candidate._id,
            status: 'HELD',
            holdExpiresAt: { $lte: now },
          })
          .session(session);

        if (!lockedSlot) {
          return;
        }

        const prevAppointmentId = lockedSlot.appointmentId;
        if (prevAppointmentId) {
          const cancelledDoc = await appointmentModel.findOneAndUpdate(
            {
              _id: prevAppointmentId,
              status: 'HELD',
              paymentStatus: { $ne: 'PAID' },
            },
            {
              $set: {
                status: 'CANCELLED',
                paymentStatus: 'NOT_REQUIRED',
                cancellation: {
                  cancelledByRole: 'SYSTEM',
                  reason: 'HOLD_EXPIRED',
                  cancelledAt: now,
                },
              },
              $inc: { statusVersion: 1 },
              $unset: { activeReservationKey: 1 },
            },
            { returnDocument: 'after', session },
          );

          if (!cancelledDoc) {
            const existingAppt = await appointmentModel
              .findOne({ _id: prevAppointmentId })
              .session(session);
            if (existingAppt && (existingAppt.paymentStatus === 'PAID' || existingAppt.status === 'CONFIRMED')) {
              return;
            }
          } else {
            cancelled = true;
            await auditService.recordAuditEvent(
              {
                actorId: null,
                actorRole: 'SYSTEM',
                entityType: 'appointment',
                entityId: prevAppointmentId,
                action: 'HOLD_EXPIRED_RELEASED',
                safeBefore: { status: 'HELD' },
                safeAfter: { status: 'CANCELLED' },
                requestId,
              },
              { session },
            );
          }
        }

        const handoff = await activeWaitlistService.offerFreedSlotTx({
          slotId: lockedSlot._id,
          doctorId: lockedSlot.doctorId,
          now,
          session,
          offerTtlMinutes,
          source: 'expired_hold',
          requestId,
        });

        released = true;
        offered = Boolean(handoff?.offered);
      });

      if (released) {
        summary.releasedSlots += 1;
        if (offered) {
          summary.offeredSlots += 1;
        }
        if (cancelled) {
          summary.cancelledAppointments += 1;
        }
      } else {
        summary.skipped += 1;
      }
    } catch {
      summary.failed += 1;
    } finally {
      if (session) {
        await session.endSession();
      }
    }
  }

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    await import('dotenv/config');
    const { loadConfig } = await import('../config/applicationConfig.js');
    const { connectDatabase, disconnectDatabase } = await import('../config/mongodb.js');
    const { createLogger } = await import('../app.js');

    const config = loadConfig();
    const logger = createLogger(config);

    try {
      await connectDatabase(config.MONGODB_URI, logger);
      const summary = await releaseExpiredHolds();
      logger.info({ summary }, 'expired holds cleanup complete');
    } finally {
      await disconnectDatabase();
    }
  })().catch((err) => {
    console.error('Failed to release expired holds:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
