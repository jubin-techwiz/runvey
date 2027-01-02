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

export type WarnLogger = { warn: (obj: object, msg: string) => void };
const REASON_CHARS = 500;

// An AiCallError as the HTTP error the error handler answers with; anything else passes through.
// The adapter's message (the provider's reason, already without the key) is logged at warn, and
// with detail (an admin checking a provider) added to the copy, so a bad setup can be fixed.
export function toHttpError(
  err: unknown,
  opts: { detail?: boolean; logger?: WarnLogger | undefined } = {},
): unknown {
  if (!(err instanceof AiCallError)) return err;
  const copy = aiMessage(err.code, err.status);
  const reason = err.message !== copy ? err.message.slice(0, REASON_CHARS) : '';
  opts.logger?.warn({ code: err.code, status: err.status, reason }, 'AI call failed');
  const message = opts.detail && reason ? `${copy} The provider said: ${reason}` : copy;
  return new HttpError(STATUS[err.code], err.code, message);
}
