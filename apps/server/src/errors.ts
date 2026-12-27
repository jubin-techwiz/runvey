import type { ErrorCode } from '@runvey/contracts';

// An error with an HTTP status and a message that is safe to show to the caller.
// The error handler sends it as the standard error envelope; anything else becomes a 500.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string) => new HttpError(400, 'VALIDATION_FAILED', message);
export const notFound = (message = 'Not found') => new HttpError(404, 'NOT_FOUND', message);
