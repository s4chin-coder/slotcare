// Responsibility: Define typed domain errors with HTTP status codes, stable error codes, and safe public messages.
// Input/Output: ({ statusCode, code, publicMessage, fieldErrors?, cause? }) -> AppError instance consumable by Express error middleware.
// Invariant: Internal cause details remain non-enumerable/non-serialized and never appear in JSON responses.

export class AppError extends Error {
  constructor({ statusCode, code, publicMessage, fieldErrors, cause }) {
    super(publicMessage, cause !== undefined ? { cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.publicMessage = publicMessage;
    if (fieldErrors !== undefined) {
      this.fieldErrors = fieldErrors;
    }
  }

  toJSON() {
    return {
      code: this.code,
      message: this.publicMessage,
      ...(this.fieldErrors ? { fieldErrors: this.fieldErrors } : {}),
    };
  }

  static badRequest(code = 'BAD_REQUEST', publicMessage = 'Request could not be processed.', options = {}) {
    return new AppError({ statusCode: 400, code, publicMessage, ...options });
  }

  static unauthorized(code = 'AUTH_REQUIRED', publicMessage = 'Please sign in again.', options = {}) {
    return new AppError({ statusCode: 401, code, publicMessage, ...options });
  }

  static forbidden(code = 'FORBIDDEN', publicMessage = 'You do not have permission to do that.', options = {}) {
    return new AppError({ statusCode: 403, code, publicMessage, ...options });
  }

  static notFound(
    code = 'RESOURCE_NOT_FOUND',
    publicMessage = 'The requested resource was not found.',
    options = {},
  ) {
    return new AppError({ statusCode: 404, code, publicMessage, ...options });
  }

  static conflict(
    code = 'CONFLICT',
    publicMessage = 'The requested change conflicts with current state.',
    options = {},
  ) {
    return new AppError({ statusCode: 409, code, publicMessage, ...options });
  }

  static validationFailed(
    fieldErrors,
    publicMessage = 'Review the highlighted fields.',
    options = {},
  ) {
    return new AppError({
      statusCode: 422,
      code: 'VALIDATION_FAILED',
      publicMessage,
      fieldErrors,
      ...options,
    });
  }

  static rateLimited(
    code = 'RATE_LIMITED',
    publicMessage = 'Too many requests. Please try again later.',
    options = {},
  ) {
    return new AppError({ statusCode: 429, code, publicMessage, ...options });
  }

  static serviceUnavailable(
    code = 'SERVICE_UNAVAILABLE',
    publicMessage = 'The service is temporarily unavailable.',
    options = {},
  ) {
    return new AppError({ statusCode: 503, code, publicMessage, ...options });
  }
}
