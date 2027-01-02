import { describe, expect, it, vi } from 'vitest';
import { toHttpError } from '../../src/ai/errors.ts';
import { AiCallError } from '../../src/ai/providers/types.ts';
import { HttpError } from '../../src/errors.ts';

describe('AI errors over HTTP', () => {
  const cause = new AiCallError('ai_provider_error', '400 schema: unsupported keyword', 400);

  it('keeps the friendly copy, and logs the reason at warn', () => {
    const warn = vi.fn();
    const out = toHttpError(cause, { logger: { warn } }) as HttpError;
    expect(out).toBeInstanceOf(HttpError);
    expect(out.message).not.toContain('unsupported keyword');
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'ai_provider_error', status: 400, reason: cause.message }),
      expect.any(String),
    );
  });

  it('adds the reason for an admin checking a provider', () => {
    const out = toHttpError(cause, { detail: true }) as HttpError;
    expect(out.message).toMatch(/error: 400\. The provider said: 400 schema: unsupported keyword/);
  });
});
