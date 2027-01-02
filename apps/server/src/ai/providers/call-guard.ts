import { APIConnectionTimeoutError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { REDACTED } from '../../security/redact.ts';
import { AiCallError, type Timeouts } from './types.ts';

export const scrub = (text: string, key: string | null): string =>
  key ? text.split(key).join(REDACTED) : text;

// The most specific message in an error's cause chain: the SDKs wrap a refused connection (the
// network guard's "private address" answer, ECONNREFUSED) in a bare "Connection error.".
function rootMessage(err: unknown): string {
  let message = err instanceof Error ? err.message : String(err);
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && cur instanceof Error && cur.cause !== undefined; depth++) {
    cur = cur.cause;
    if (cur instanceof Error && cur.message) message = cur.message;
  }
  return message;
}

// One provider call's timers. The fetch it hands the SDK resets the idle timer on every byte of
// the response (SSE pings included, which the SDKs don't surface), and aborts the call when either
// timer runs out.
export class CallGuard {
  private readonly controller = new AbortController();
  private idle: NodeJS.Timeout | undefined;
  private readonly total: NodeJS.Timeout;
  private readonly timeouts: Timeouts;
  timedOut = false;
  readonly signal: AbortSignal;

  constructor(timeouts: Timeouts, outer?: AbortSignal) {
    this.timeouts = timeouts;
    this.signal = outer ? AbortSignal.any([outer, this.controller.signal]) : this.controller.signal;
    this.total = setTimeout(() => this.expire(), timeouts.totalMs);
    this.touch();
  }

  private expire() {
    this.timedOut = true;
    this.controller.abort(
      new DOMException('The AI provider did not answer in time.', 'TimeoutError'),
    );
  }

  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.expire(), this.timeouts.idleMs);
  }

  done() {
    clearTimeout(this.idle);
    clearTimeout(this.total);
  }

  wrap(base: typeof fetch): typeof fetch {
    return async (input, init) => {
      const res = await base(input, { ...init, signal: this.signal });
      this.touch();
      if (!res.body) return res;
      const body = res.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform: (chunk, ctl) => {
            this.touch();
            ctl.enqueue(chunk);
          },
        }),
      );
      return new Response(body, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    };
  }

  // Turns whatever an SDK threw into an AiCallError, with the key scrubbed from its text.
  toError(err: unknown, key: string | null): unknown {
    if (err instanceof AiCallError) return err;
    if (
      this.timedOut ||
      err instanceof APIConnectionTimeoutError ||
      err instanceof OpenAI.APIConnectionTimeoutError
    ) {
      return new AiCallError('ai_timeout', 'The AI provider did not answer in time.');
    }
    if (err instanceof APIUserAbortError || err instanceof OpenAI.APIUserAbortError) return err;
    if (
      (err instanceof APIError || err instanceof OpenAI.APIError) &&
      typeof err.status === 'number'
    ) {
      return new AiCallError('ai_provider_error', scrub(err.message, key), err.status);
    }
    return new AiCallError('ai_provider_error', scrub(rootMessage(err), key));
  }
}
