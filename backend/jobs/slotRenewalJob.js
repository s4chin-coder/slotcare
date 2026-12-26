// Responsibility: Extend rolling 60-day availability slots for active non-deleted doctors on server start and daily thereafter.
// Input/Output: ({ now, horizonDays, intervalMs, logger, doctorModel, availabilityService, materializeFn }) -> safe summary / { stop }.
// Invariant: Insert-only ($setOnInsert), skips inactive/soft-deleted doctors, single-flight guarded, per-doctor error isolated, zero PII logged.

import { pathToFileURL } from 'node:url';
import Doctor from '../models/doctorModel.js';
import { DEFAULT_HORIZON_DAYS } from '../constants/appointmentStates.js';
import { createAvailabilityService } from '../services/availabilityService.js';

export const DEFAULT_SLOT_RENEWAL_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function createSlotRenewalRunner({
  doctorModel = Doctor,
  availabilityService = createAvailabilityService({ doctorModel }),
  materializeFn = null,
  horizonDays = DEFAULT_HORIZON_DAYS,
  logger = null,
  nowFn = () => new Date(),
} = {}) {
  let running = false;

  const runDoctor =
    materializeFn ??
    ((doc, opts) =>
      availabilityService.materializeDoctorSlots(doc._id, {
        now: opts.now,
        horizonDays: opts.horizonDays,
        insertOnly: true,
      }));

  async function runOnce({ trigger = 'manual', now = nowFn() } = {}) {
    if (running) {
      const skippedSummary = {
        trigger,
        horizonDays,
        doctorsScanned: 0,
        doctorsSucceeded: 0,
        doctorsFailed: 0,
        slotsInserted: 0,
        durationMs: 0,
        skipped: true,
        reason: 'ALREADY_RUNNING',
      };
      logger?.info({ summary: skippedSummary }, 'slot renewal skipped (already running)');
      return skippedSummary;
    }

    running = true;
    const startedAtMs = Date.now();
    let doctorsScanned = 0;
    let doctorsSucceeded = 0;
    let doctorsFailed = 0;
    let slotsInserted = 0;

    try {
      // Intentionally include acceptingBookings: false so paused doctors stay calendar-ready.
      const doctors = await doctorModel
        .find({ active: true, deletedAt: null })
        .select('_id schedule scheduleVersion timezone active deletedAt')
        .lean();

      doctorsScanned = doctors.length;

      for (const doc of doctors) {
        try {
          const result = await runDoctor(doc, { now, horizonDays });
          slotsInserted += result?.upsertedCount ?? 0;
          doctorsSucceeded += 1;
        } catch (err) {
          doctorsFailed += 1;
          logger?.warn(
            {
              doctorId: String(doc._id),
              errorCode: typeof err?.code === 'string' ? err.code : 'RENEWAL_ERROR',
              message: err instanceof Error ? err.message : 'Unknown renewal error',
            },
            'slot renewal failed for doctor',
          );
        }
      }

      const summary = {
        trigger,
        horizonDays,
        doctorsScanned,
        doctorsSucceeded,
        doctorsFailed,
        slotsInserted,
        durationMs: Date.now() - startedAtMs,
        skipped: false,
      };
      logger?.info({ summary }, 'slot renewal complete');
      return summary;
    } catch (err) {
      const summary = {
        trigger,
        horizonDays,
        doctorsScanned,
        doctorsSucceeded,
        doctorsFailed,
        slotsInserted,
        durationMs: Date.now() - startedAtMs,
        skipped: false,
      };
      logger?.error(
        {
          err,
          summary,
        },
        'slot renewal batch failed',
      );
      return summary;
    } finally {
      running = false;
    }
  }

  return { runOnce };
}

export async function renewDoctorSlots(options = {}) {
  const runner = createSlotRenewalRunner(options);
  return runner.runOnce({
    trigger: options.trigger ?? 'manual',
    now: options.now ?? new Date(),
  });
}

export function startSlotRenewalJob({
  nowFn = () => new Date(),
  horizonDays = DEFAULT_HORIZON_DAYS,
  intervalMs = DEFAULT_SLOT_RENEWAL_INTERVAL_MS,
  logger = null,
  runOnStart = true,
  renewFn = null,
  doctorModel = Doctor,
  availabilityService = createAvailabilityService({ doctorModel }),
  materializeFn = null,
} = {}) {
  const runner = createSlotRenewalRunner({
    doctorModel,
    availabilityService,
    materializeFn,
    horizonDays,
    logger,
    nowFn,
  });

  const execute = async (trigger) => {
    try {
      if (renewFn) {
        return await renewFn({ trigger, now: nowFn(), horizonDays });
      }
      return await runner.runOnce({ trigger, now: nowFn() });
    } catch (err) {
      logger?.error({ err, trigger }, 'scheduled slot renewal failed');
      return null;
    }
  };

  let stopped = false;
  let timer = null;
  let activePromise = null;

  const scheduleRun = (trigger) => {
    if (stopped) {
      return Promise.resolve(null);
    }
    activePromise = execute(trigger);
    return activePromise;
  };

  if (runOnStart) {
    void scheduleRun('startup');
  }

  timer = setInterval(() => {
    void scheduleRun('daily');
  }, intervalMs);
  timer.unref?.();

  function stop() {
    if (stopped) {
      return;
    }
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    stop,
    runNow: (trigger = 'manual') => scheduleRun(trigger),
    getActivePromise: () => activePromise,
  };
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
      await renewDoctorSlots({ logger, trigger: 'cli' });
    } finally {
      await disconnectDatabase();
    }
  })().catch((err) => {
    console.error('Failed to renew doctor slots:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
