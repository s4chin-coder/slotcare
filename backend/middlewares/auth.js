// Responsibility: Provide Express 5-safe Zod request validation, Authorization Bearer JWT authentication, and RBAC guards.
// Input/Output: Incoming HTTP requests -> req.validated, req.auth, and req.account on success, or typed AppError (401/403/422) via next().
// Invariant: Never mutates req.query/req.params/req.body, rejects legacy custom token headers, and checks active tokenVersion on every request.

import { z } from 'zod';
import { AppError } from '../utils/appError.js';
import { verifyAccessToken } from '../services/authService.js';

const BEARER_HEADER_REGEX = /^Bearer\s+([^\s]+)$/i;

function mergeFieldErrors(target, source) {
  for (const [key, messages] of Object.entries(source)) {
    if (!target[key]) {
      target[key] = [...messages];
    } else {
      target[key].push(...messages);
    }
  }
}

export function validateRequest({ body, params, query } = {}) {
  return (req, _res, next) => {
    const parsed = {};
    const fieldErrors = {};
    let hasErrors = false;

    const checks = [
      ['body', body, req.body],
      ['params', params, req.params],
      ['query', query, req.query],
    ];

    for (const [source, schema, value] of checks) {
      if (!schema) {
        continue;
      }
      const result = schema.safeParse(value);
      if (!result.success) {
        hasErrors = true;
        const flattened = z.flattenError(result.error);
        mergeFieldErrors(fieldErrors, flattened.fieldErrors);
        if (Array.isArray(flattened.formErrors) && flattened.formErrors.length > 0) {
          mergeFieldErrors(fieldErrors, { [source]: flattened.formErrors });
        }
      } else {
        parsed[source] = result.data;
      }
    }

    if (hasErrors) {
      next(AppError.validationFailed(fieldErrors));
      return;
    }

    req.validated = {
      ...(req.validated || {}),
      ...parsed,
    };
    next();
  };
}

export function createAuthMiddleware({ config, authService }) {
  async function authenticate(req, _res, next) {
    try {
      const authHeader = req.headers?.authorization;
      if (typeof authHeader !== 'string') {
        throw AppError.unauthorized('AUTH_REQUIRED', 'Please sign in again.');
      }

      const match = BEARER_HEADER_REGEX.exec(authHeader.trim());
      if (!match) {
        throw AppError.unauthorized('AUTH_REQUIRED', 'Please sign in again.');
      }

      const token = match[1];
      const payload = verifyAccessToken(token, config);
      const account = await authService.getActiveAccount({
        userId: payload.sub,
        role: payload.role,
        tokenVersion: payload.tokenVersion,
      });

      req.auth = {
        userId: String(payload.sub),
        role: payload.role,
        tokenVersion: payload.tokenVersion,
      };
      req.account = account;
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireRole(...allowedRoles) {
    return (req, _res, next) => {
      if (!req.auth) {
        next(AppError.unauthorized('AUTH_REQUIRED', 'Please sign in again.'));
        return;
      }
      if (!allowedRoles.includes(req.auth.role)) {
        next(AppError.forbidden('FORBIDDEN', 'You do not have permission to do that.'));
        return;
      }
      next();
    };
  }

  return {
    authenticate,
    requireRole,
  };
}
