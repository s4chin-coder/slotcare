// Responsibility: Coordinate startup catch-up and periodic hold release, offer expiry advancement, and waitlist email dispatch.
// Input/Output: ({ nowFn, intervalMs, offerTtlMinutes, emailSender, frontendBaseUrl, ... }) -> single-flight runner & { stop, runNow }.
// Invariant: Phases execute sequentially with independent error isolation, .unref() timer, clean stop(), and zero PII/secret logs.

import { pathToFileURL } from 'node:url';
import { releaseExpiredHolds } from './releaseExpiredHolds.js';
import { createWaitlistService } from '../services/waitlistService.js';
import { dispatchPendingWaitlistEmails } from '../services/waitlistEmailDispatcher.js';

export const DEFAULT_WAITLIST_SWEEP_INTERVAL_MS = 60 * 1000;

export function createWaitlistJobRunner({
  nowFn = () => new Date(),
  offerTtlMinutes = 30,
  emailSender = null,
  frontendBaseUrl = null,
  maxAttempts = 5,
  retryBaseSeconds = 60,
  releaseHoldsFn = null,
  expireOffersFn = null,
  dispatchEmailsFn = null,
  logger = null,
} = {}) {
  const defaultWaitlistService = expireOffersFn
    ? null
    : createWaitlistService({ defaultOfferTtlMinutes: offerTtlMinutes });

  const runReleaseHolds =
    releaseHoldsFn ??
    ((opts) =>
      releaseExpiredHolds({
        now: opts.now,
        offerTtlMinutes: opts.offerTtlMinutes,
        waitlistService: defaultWaitlistService ?? undefined,
      }));

  const runExpireOffers =
    expireOffersFn ??
    ((opts) =>
      defaultWaitlistService.expireAndAdvanceWaitlistOffers({
        now: opts.now,
        offerTtlMinutes: opts.offerTtlMinutes,
      }));

  const runDispatchEmails =
    dispatchEmailsFn ??
    ((opts) =>
      dispatchPendingWaitlistEmails({
        now: opts.now,
        emailSender,
        frontendBaseUrl,
        maxAttempts,
        retryBaseSeconds,
        logger,
      }));

  let running = false;

  async function runOnce({ trigger = 'manual', now = nowFn() } = {}) {
    if (running) {
      const skippedSummary = {
        trigger,
        skipped: true,
        reason: 'ALREADY_RUNNING',
        durationMs: 0,
      };
      logger?.info({ summary: skippedSummary }, 'waitlist sweep skipped (already running)');
      return skippedSummary;
    }

    running = true;
    const startedAtMs = Date.now();
    const phases = {
      releaseHolds: null,
      expireOffers: null,
      dispatchEmails: null,
    };
    const errors = {};

    try {
      // Phase 1: Release unpaid expired HELD appointments (hands off directly to OFFERED).
      try {
        phases.releaseHolds = await runReleaseHolds({ now, offerTtlMinutes });
      } catch (err) {
        errors.releaseHolds = err instanceof Error ? err.message : 'Unknown phase error';
        logger?.error({ err, phase: 'releaseHolds', trigger }, 'waitlist sweep phase failed');
      }

      // Phase 2: Expire overdue OFFERED waitlist entries and advance FIFO or return to AVAILABLE.
      try {
        phases.expireOffers = await runExpireOffers({ now, offerTtlMinutes });
      } catch (err) {
        errors.expireOffers = err instanceof Error ? err.message : 'Unknown phase error';
        logger?.error({ err, phase: 'expireOffers', trigger }, 'waitlist sweep phase failed');
      }

      // Phase 3: Dispatch due PENDING waitlist offer emails strictly outside DB transactions.
      try {
        phases.dispatchEmails = await runDispatchEmails({
          now,
          emailSender,
          frontendBaseUrl,
          maxAttempts,
          retryBaseSeconds,
          logger,
        });
      } catch (err) {
        errors.dispatchEmails = err instanceof Error ? err.message : 'Unknown phase error';
        logger?.error({ err, phase: 'dispatchEmails', trigger }, 'waitlist sweep phase failed');
      }

      const summary = {
        trigger,
        skipped: false,
        phases,
        phaseErrorCount: Object.keys(errors).length,
        durationMs: Date.now() - startedAtMs,
      };
      logger?.info({ summary }, 'waitlist sweep complete');
      return summary;
    } finally {
      running = false;
    }
  }

  return { runOnce };
}

export function startWaitlistJob({
  nowFn = () => new Date(),
  intervalMs = DEFAULT_WAITLIST_SWEEP_INTERVAL_MS,
  runOnStart = true,
  offerTtlMinutes = 30,
  emailSender = null,
  frontendBaseUrl = null,
  maxAttempts = 5,
  retryBaseSeconds = 60,
  releaseHoldsFn = null,
  expireOffersFn = null,
  dispatchEmailsFn = null,
  logger = null,
} = {}) {
  const runner = createWaitlistJobRunner({
    nowFn,
    offerTtlMinutes,
    emailSender,
    frontendBaseUrl,
    maxAttempts,
    retryBaseSeconds,
    releaseHoldsFn,
    expireOffersFn,
    dispatchEmailsFn,
    logger,
  });

  let stopped = false;
  let timer = null;
  let activePromise = null;

  const scheduleRun = (trigger) => {
    if (stopped) {
      return Promise.resolve(null);
    }
    activePromise = runner.runOnce({ trigger, now: nowFn() });
    return activePromise;
  };

  if (runOnStart) {
    void scheduleRun('startup');
  }

  timer = setInterval(() => {
    void scheduleRun('interval');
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
    const { createSmtpEmailSender } = await import('../services/emailSender.js');

    const config = loadConfig();
    const logger = createLogger(config);
    const emailSender = createSmtpEmailSender({ smtp: config.smtp, logger });

    try {
      await connectDatabase(config.MONGODB_URI, logger);
      const runner = createWaitlistJobRunner({
        offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES,
        emailSender,
        frontendBaseUrl: config.FRONTEND_BASE_URL,
        maxAttempts: config.WAITLIST_EMAIL_MAX_ATTEMPTS,
        retryBaseSeconds: config.WAITLIST_EMAIL_RETRY_BASE_SECONDS,
        logger,
      });
      await runner.runOnce({ trigger: 'cli' });
    } finally {
      await disconnectDatabase();
    }
  })().catch((err) => {
    console.error('Failed to run waitlist sweep:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
