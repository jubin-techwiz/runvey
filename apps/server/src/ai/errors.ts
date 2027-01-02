import { AI_ERROR_MESSAGES, type AiErrorCode } from '@runvey/contracts';
import { HttpError } from '../errors.ts';
import { AiCallError } from './providers/types.ts';

// How each AI failure answers over HTTP.
const STATUS: Record<AiErrorCode, number> = {
  ai_not_configured: 503,
  ai_disabled: 403,
  ai_quota: 429,
  ai_refused: 422,
  ai_provider_error: 502,
  ai_bad_output: 502,
  ai_timeout: 504,
};

// The copy a person sees for an AI failure (spec §5.2), with the provider's status filled in.
export function aiMessage(code: AiErrorCode, status?: number): string {
  return AI_ERROR_MESSAGES[code].replace(
    '{status}',
    status === undefined ? 'no response' : String(status),
  );
}

export function aiError(code: AiErrorCode, status?: number): AiCallError {
  return new AiCallError(code, aiMessage(code, status), status);
}

// An AiCallError as the HTTP error the error handler answers with; anything else passes through.
export function toHttpError(err: unknown): unknown {
  if (!(err instanceof AiCallError)) return err;
  return new HttpError(STATUS[err.code], err.code, aiMessage(err.code, err.status));
}
