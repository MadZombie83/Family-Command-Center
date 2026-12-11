/** Errors that carry an HTTP status, so route handlers can just throw. */
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  current?: unknown;

  constructor(status: number, code: string, message?: string, extra?: { details?: unknown; current?: unknown }) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.details = extra?.details;
    this.current = extra?.current;
  }

  static badRequest(message: string, details?: unknown): ApiError {
    return new ApiError(400, 'bad_request', message, { details });
  }
  static unauthorized(message = 'Sign in to continue'): ApiError {
    return new ApiError(401, 'unauthorized', message);
  }
  static forbidden(message = 'Your profile does not have permission to do that'): ApiError {
    return new ApiError(403, 'forbidden', message);
  }
  static notFound(message = 'Not found'): ApiError {
    return new ApiError(404, 'not_found', message);
  }
  static conflict(message: string, current?: unknown): ApiError {
    return new ApiError(409, 'conflict', message, { current });
  }
  static tooMany(message = 'Too many attempts. Wait a moment and try again.'): ApiError {
    return new ApiError(429, 'rate_limited', message);
  }
}

export function assert(condition: unknown, err: ApiError): asserts condition {
  if (!condition) throw err;
}
