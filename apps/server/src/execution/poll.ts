import type { Assertion, PollOptions, PollRecord } from '@runvey/contracts';
import { evaluateAssertions } from './assertions.ts';
import { jsonFirst, parseJsonBody } from './jsonpath.ts';
import type { SentRequest } from './request-runner.ts';
import type { StepIo } from './step-registry.ts';

// No single wait (backoff or a server hint) is longer than this.
export const POLL_MAX_DELAY_MS = 60_000;
// Requests per step, whatever the timeout and interval say.
export const POLL_MAX_ATTEMPTS = 1000;
const LOG_HEAD = 10;
const LOG_TAIL = 40;

export type PollClock = { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> };

export const realClock: PollClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
    }),
};

export type PollOutcome = PollRecord['outcome'];
type Attempt = PollRecord['log'][number];

export type PollResult = {
  // The final attempt; null when the run was cancelled before the first.
  last: SentRequest | null;
  outcome: PollOutcome;
  attempts: number;
  log: Attempt[];
  elapsedMs: number;
  // Which condition decided it, by number and path (never a value from the response).
  detail?: string;
};

// The wait after n attempts: none = interval, linear = interval × n, exponential = interval × 2^(n-1).
export function backoffDelay(
  backoff: PollOptions['backoff'],
  intervalMs: number,
  n: number,
): number {
  const raw =
    backoff === 'linear'
      ? intervalMs * n
      : backoff === 'exponential'
        ? intervalMs * 2 ** Math.min(n - 1, 30)
        : intervalMs;
  return Math.min(POLL_MAX_DELAY_MS, raw);
}

// A Retry-After value (seconds or an HTTP date) in ms from now; undefined when it is neither.
export function parseRetryAfter(value: string, now: number): number | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  if (/^[+-]?\d/.test(v) && !/[a-z]/i.test(v)) return undefined;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

const label = (a: Assertion) =>
  a.type === 'jsonpath' ? ` (${a.jsonPath})` : a.type === 'status' ? ' (status)' : '';

type Verdict = { state: 'met' | 'failWhen' | 'pending'; detail?: string };

// A response that never came is a miss for both sides. failWhen is looked at first.
function verdict(options: PollOptions, sent: SentRequest): Verdict {
  const res = sent.response;
  if (!res) return sent.error ? { state: 'pending', detail: sent.error } : { state: 'pending' };
  const checked = { status: res.status, body: res.body.toString('utf8') };
  const hit = evaluateAssertions(checked, options.failWhen).findIndex((r) => r.passed);
  if (hit !== -1) {
    const a = options.failWhen[hit] as Assertion;
    return { state: 'failWhen', detail: `stop condition ${hit + 1} matched${label(a)}` };
  }
  const missed = evaluateAssertions(checked, options.until).findIndex((r) => !r.passed);
  if (missed === -1) return { state: 'met' };
  const a = options.until[missed] as Assertion;
  return { state: 'pending', detail: `condition ${missed + 1} not met${label(a)}` };
}

// The server's own idea of when to look again, in ms, or undefined.
function serverHint(options: PollOptions, sent: SentRequest, now: number): number | undefined {
  const res = sent.response;
  if (!options.honourRetryAfter || !res) return undefined;
  if (options.retryAfterJsonPath) {
    const v = jsonFirst(parseJsonBody(res.body.toString('utf8')), options.retryAfterJsonPath);
    const secs = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  }
  const header = res.headers['retry-after'];
  const value = Array.isArray(header) ? header[0] : header;
  return value === undefined ? undefined : parseRetryAfter(value, now);
}

const compact = (log: Attempt[]) =>
  log.length <= LOG_HEAD + LOG_TAIL ? log : [...log.slice(0, LOG_HEAD), ...log.slice(-LOG_TAIL)];

// Sends until every `until` condition holds, a `failWhen` condition matches, the step's timeout or
// the run's time budget runs out, or the run is cancelled. Each wait is the backoff delay, or the
// server's Retry-After when that is longer, never more than a minute.
export async function pollRequest(
  send: () => Promise<SentRequest>,
  options: PollOptions,
  io: StepIo,
  clock: PollClock = realClock,
): Promise<PollResult> {
  const start = clock.now();
  const log: Attempt[] = [];
  let last: SentRequest | null = null;
  let outcome: PollOutcome = 'timeout';
  let detail: string | undefined;
  const finish = (): PollResult => ({
    last,
    outcome,
    attempts: log.length,
    log: compact(log),
    elapsedMs: clock.now() - start,
    ...(detail !== undefined ? { detail } : {}),
  });
  if (io.signal.aborted) {
    outcome = 'stopped';
    return finish();
  }

  for (let n = 1; ; n++) {
    const at = clock.now();
    last = await send();
    const status = last.response?.status ?? null;
    log.push({ attempt: n, status, elapsedMs: at - start });
    const v = verdict(options, last);
    detail = v.detail;

    let next: number | null = null;
    if (v.state !== 'pending') outcome = v.state;
    else if (n >= POLL_MAX_ATTEMPTS) outcome = 'timeout';
    else if (io.signal.aborted) outcome = 'stopped';
    else {
      const now = clock.now();
      const hint = serverHint(options, last, now);
      const delay = Math.min(
        POLL_MAX_DELAY_MS,
        Math.max(backoffDelay(options.backoff, options.intervalMs, n), hint ?? 0),
      );
      const remaining = io.budget.deadline - now;
      if (now - start + delay > options.timeoutMs || remaining <= 0) outcome = 'timeout';
      else next = Math.min(delay, remaining);
    }
    io.emit({
      type: 'step-progress',
      path: io.path,
      attempt: n,
      elapsedMs: clock.now() - start,
      lastStatus: status,
      nextInMs: next,
    });
    if (next === null) return finish();

    await clock.sleep(next, io.signal);
    if (io.signal.aborted) {
      outcome = 'stopped';
      return finish();
    }
    if (clock.now() > io.budget.deadline) {
      outcome = 'timeout';
      return finish();
    }
  }
}
