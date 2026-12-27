import type { ErrorCode } from '@runvey/contracts';

// An error with an HTTP status and a message that is safe to show to the caller.
// The error handler sends it as the standard error envelope; anything else becomes a 500.
export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string) => new HttpError(400, 'VALIDATION_FAILED', message);
export const notFound = (message = 'Not found') => new HttpError(404, 'NOT_FOUND', message);
export const unauthenticated = (message = 'Sign in to continue.') =>
  new HttpError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message: string) => new HttpError(403, 'FORBIDDEN', message);
export const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
export const gone = (message: string) => new HttpError(410, 'GONE', message);
export const preconditionFailed = (message: string) =>
  new HttpError(412, 'PRECONDITION_FAILED', message);
export const rateLimited = (message: string) => new HttpError(429, 'RATE_LIMITED', message);
export const unavailable = (message: string) => new HttpError(503, 'UNAVAILABLE', message);
