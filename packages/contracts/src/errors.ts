import { z } from 'zod';

export const ErrorCode = z.enum([
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'INVALID_DEFINITION',
  'PAYLOAD_TOO_LARGE',
  'BLOCKED_DESTINATION',
  'FETCH_FAILED',
  'UNAUTHENTICATED',
  'INVALID_TOKEN',
  'INSUFFICIENT_SCOPE',
  'FORBIDDEN',
  'ORIGIN_MISMATCH',
  'CONFLICT',
  'GONE',
  'PRECONDITION_FAILED',
  'RATE_LIMITED',
  'QUEUE_FULL',
  'UNAVAILABLE',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorEnvelope = z
  .object({
    error: z.object({ code: ErrorCode, message: z.string() }),
  })
  .meta({ id: 'ErrorEnvelope' });

export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
