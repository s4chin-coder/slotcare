// Responsibility: Compose the Express 5 HTTP application with security middleware, redacted logging, Core MVP routes, and safe errors.
// Input/Output: ({ config, logger, isDatabaseReady, services? }) -> configured Express app; factories for Pino logger and auth limiter.
// Invariant: Raw-body Razorpay webhook mounts before express.json(), logs redact secrets, and responses never leak internals.

import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { createAuthService } from './services/authService.js';
import { createAvailabilityService } from './services/availabilityService.js';
import { createAuditService } from './services/auditService.js';
import { createAppointmentService } from './services/appointmentService.js';
import { createPaymentAndNotificationService } from './services/paymentAndNotificationService.js';
import { createWaitlistService } from './services/waitlistService.js';
import { createConsultationAnalyticsService } from './services/consultationAnalyticsService.js';
import { createAdminDoctorService } from './services/adminDoctorService.js';
import { createAuthMiddleware } from './middlewares/auth.js';
import { createAuthController } from './controllers/authController.js';
import { createDoctorController } from './controllers/doctorController.js';
import { createAppointmentController } from './controllers/appointmentController.js';
import { createPaymentAndNotificationController } from './controllers/paymentAndNotificationController.js';
import { createClinicController } from './controllers/clinicController.js';
import { createAdminDoctorController } from './controllers/adminDoctorController.js';
import { createWaitlistController } from './controllers/waitlistController.js';
import { createAuthRoutes } from './routes/v1/authRoutes.js';
import { createDoctorRoutes } from './routes/v1/doctorRoutes.js';
import { createAppointmentRoutes } from './routes/v1/appointmentRoutes.js';
import {
  createNotificationRoutes,
  createPaymentRoutes,
  createRazorpayWebhookRouter,
} from './routes/v1/paymentAndNotificationRoutes.js';
import { createClinicRoutes } from './routes/v1/clinicRoutes.js';
import { createAdminDoctorRoutes } from './routes/v1/adminDoctorRoutes.js';
import { createWaitlistRoutes } from './routes/v1/waitlistRoutes.js';

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  'token',
  '*.password',
  '*.token',
  '*.authorization',
  '*.signature',
  'razorpaySignature',
  'rawBody',
];

function createRateLimitHandler() {
  return (req, res) => {
    res.status(429).json({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
      requestId: req.id,
    });
  };
}

export function createLogger(config, destination) {
  const options = {
    level: config.LOG_LEVEL,
    redact: {
      paths: REDACT_PATHS,
      censor: '[Redacted]',
    },
  };

  return destination ? pino(options, destination) : pino(options);
}

export function createAuthRateLimiter(config) {
  void config;
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: createRateLimitHandler(),
  });
}

function createGeneralRateLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.path === '/api/v1/health',
    handler: createRateLimitHandler(),
  });
}

export function createApp({ config, logger, isDatabaseReady, services = {} }) {
  const auditService = services.auditService ?? createAuditService();
  const authService =
    services.authService ??
    createAuthService({
      config,
      auditService,
      imageStorage: services.imageStorage ?? null,
      logger,
    });
  const availabilityService = services.availabilityService ?? createAvailabilityService();
  const paymentAndNotificationService =
    services.paymentAndNotificationService ??
    createPaymentAndNotificationService({
      config,
      razorpayClient: services.razorpayClient ?? null,
      paymentFetchFn: services.paymentFetchFn ?? globalThis.fetch,
      auditService,
      logger,
    });
  const waitlistService =
    services.waitlistService ??
    createWaitlistService({
      auditService,
      paymentAndNotificationService,
      defaultOfferTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
      defaultHoldMinutes: config.HOLD_MINUTES ?? 10,
    });
  const appointmentService =
    services.appointmentService ??
    createAppointmentService({
      auditService,
      waitlistService,
      defaultOfferTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
    });
  const consultationAnalyticsService =
    services.consultationAnalyticsService ??
    createConsultationAnalyticsService({
      auditService,
      paymentAndNotificationService,
    });
  const adminDoctorService =
    services.adminDoctorService ??
    createAdminDoctorService({
      config,
      auditService,
      availabilityService,
      imageStorage: services.imageStorage ?? null,
    });

  const { authenticate, requireRole } = createAuthMiddleware({ config, authService });
  const authController = createAuthController({ authService });
  const doctorController = createDoctorController({ availabilityService });
  const appointmentController = createAppointmentController({ appointmentService, config });
  const paymentAndNotificationController = createPaymentAndNotificationController({
    paymentAndNotificationService,
  });
  const clinicController = createClinicController({ consultationAnalyticsService });
  const adminDoctorController = createAdminDoctorController({ adminDoctorService });
  const waitlistController = createWaitlistController({ waitlistService, config });

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId(req, res) {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : crypto.randomUUID();
        res.setHeader('X-Request-ID', id);
        return id;
      },
      autoLogging: {
        ignore: (req) => req.url === '/api/v1/health',
      },
      serializers: {
        req(req) {
          return {
            id: req.id,
            method: req.method,
            url: req.url,
            remoteAddress: req.socket?.remoteAddress,
            userAgent: req.headers?.['user-agent'],
          };
        },
        res(res) {
          return {
            statusCode: res.statusCode,
          };
        },
      },
      customLogLevel(_req, res, err) {
        if (err || res.statusCode >= 500) {
          return 'error';
        }
        if (res.statusCode >= 400) {
          return 'warn';
        }
        return 'info';
      },
    }),
  );

  app.use(helmet());

  const allowedOrigins = new Set(config.CORS_ALLOWED_ORIGINS);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        const corsError = new Error('Origin not allowed by CORS policy');
        corsError.statusCode = 403;
        corsError.code = 'FORBIDDEN';
        corsError.publicMessage = 'Origin is not permitted.';
        callback(corsError);
      },
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-ID'],
    }),
  );

  app.use(createGeneralRateLimiter());

  // Raw-body Razorpay webhook route MUST be mounted BEFORE express.json()
  app.use(
    '/api/v1/payments/razorpay/webhook',
    createRazorpayWebhookRouter({ paymentAndNotificationController }),
  );

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/v1/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'slotcare-backend',
      requestId: req.id,
    });
  });

  app.get('/api/v1/readiness', (req, res) => {
    if (isDatabaseReady()) {
      res.status(200).json({
        status: 'ready',
        database: 'connected',
        requestId: req.id,
      });
      return;
    }

    res.status(503).json({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service dependencies are not ready.',
      requestId: req.id,
    });
  });

  // Core MVP versioned API routers
  app.use(
    '/api/v1/auth',
    createAuthRoutes({
      authController,
      authenticate,
      requireRole,
      authLimiter: createAuthRateLimiter(config),
    }),
  );
  app.use(
    '/api/v1/doctors',
    createDoctorRoutes({
      doctorController,
      authenticate,
      requireRole,
    }),
  );
  app.use(
    '/api/v1/appointments',
    createAppointmentRoutes({
      appointmentController,
      authenticate,
      requireRole,
    }),
  );
  app.use(
    '/api/v1/payments',
    createPaymentRoutes({
      paymentAndNotificationController,
      authenticate,
      requireRole,
      paymentLimiter: createAuthRateLimiter(config),
    }),
  );
  app.use(
    '/api/v1/notifications',
    createNotificationRoutes({
      paymentAndNotificationController,
      authenticate,
    }),
  );

  app.use(
    '/api/v1/waitlist',
    createWaitlistRoutes({
      waitlistController,
      authenticate,
      requireRole,
    }),
  );

  app.use(
    '/api/v1/clinic/admin/doctors',
    createAdminDoctorRoutes({
      adminDoctorController,
      authenticate,
      requireRole,
    }),
  );

  app.use(
    '/api/v1/clinic',
    createClinicRoutes({
      clinicController,
      authenticate,
      requireRole,
    }),
  );

  app.use((req, res) => {
    res.status(404).json({
      code: 'RESOURCE_NOT_FOUND',
      message: 'The requested resource was not found.',
      requestId: req.id,
    });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    let statusCode = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please provide the request ID if contacting support.';
    let fieldErrors;

    if (err?.type === 'entity.parse.failed') {
      statusCode = 400;
      code = 'BAD_REQUEST';
      message = 'Malformed JSON request body.';
    } else if (err?.type === 'entity.too.large') {
      statusCode = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request payload exceeds allowed limit.';
    } else if (
      typeof err?.statusCode === 'number' &&
      err.statusCode >= 400 &&
      err.statusCode < 600 &&
      typeof err.code === 'string' &&
      typeof err.publicMessage === 'string'
    ) {
      statusCode = err.statusCode;
      code = err.code;
      message = err.publicMessage;
      if (err.fieldErrors && typeof err.fieldErrors === 'object') {
        fieldErrors = err.fieldErrors;
      }
    }

    const activeLogger = req.log ?? logger;
    activeLogger.error({ err, code }, 'request failed');

    res.status(statusCode).json({
      code,
      message,
      requestId: req.id,
      ...(fieldErrors ? { fieldErrors } : {}),
    });
  });

  return app;
}
