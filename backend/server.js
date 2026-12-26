// Responsibility: Bootstrap configuration, database readiness, HTTP listener, and graceful shutdown for the backend process.
// Input/Output: process.env -> running HTTP server on config.PORT; handles SIGINT/SIGTERM and fatal process errors.
// Invariant: Fails fast on invalid config or DB failure before listening, and logs no secrets or connection URIs.

import 'dotenv/config';
import { loadConfig } from './config/applicationConfig.js';
import { connectDatabase, disconnectDatabase, isDatabaseReady } from './config/mongodb.js';
import { createApp, createLogger } from './app.js';
import { startSlotRenewalJob } from './jobs/slotRenewalJob.js';
import { startWaitlistJob } from './jobs/waitlistJob.js';
import { createSmtpEmailSender } from './services/emailSender.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function startServer() {
  const config = loadConfig();
  const logger = createLogger(config);

  process.on('unhandledRejection', (err) => {
    logger.fatal({ err }, 'unhandled promise rejection');
    process.exit(1);
  });

  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception');
    process.exit(1);
  });

  await connectDatabase(config.MONGODB_URI, logger);

  const emailSender = createSmtpEmailSender({ smtp: config.smtp, logger });
  if (!emailSender.enabled) {
    logger.warn({ reason: 'EMAIL_TRANSPORT_DISABLED' }, 'waitlist SMTP email transport is disabled');
  }

  const slotRenewalJob = startSlotRenewalJob({ logger });
  const waitlistJob = startWaitlistJob({
    intervalMs: config.WAITLIST_SWEEP_INTERVAL_SECONDS * 1000,
    offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES,
    emailSender,
    frontendBaseUrl: config.FRONTEND_BASE_URL,
    maxAttempts: config.WAITLIST_EMAIL_MAX_ATTEMPTS,
    retryBaseSeconds: config.WAITLIST_EMAIL_RETRY_BASE_SECONDS,
    logger,
  });
  const app = createApp({ config, logger, isDatabaseReady });
  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, 'server started');
  });

  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    slotRenewalJob.stop();
    waitlistJob.stop();
    logger.info({ signal }, 'shutdown initiated');

    const forceExitTimer = setTimeout(() => {
      logger.error({ signal }, 'forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr }, 'error closing http server');
        clearTimeout(forceExitTimer);
        process.exit(1);
      }

      try {
        await disconnectDatabase();
        logger.info('shutdown complete');
        clearTimeout(forceExitTimer);
        process.exit(0);
      } catch (dbErr) {
        logger.error({ err: dbErr }, 'error disconnecting database');
        clearTimeout(forceExitTimer);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
