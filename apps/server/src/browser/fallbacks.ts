// Selector healing. When an action's selector finds nothing, its recorded fallback selectors are
// tried in order, each with a short probe: they catch "the page changed", not "the page is slow".
// If every one fails, the whole ladder is tried once more after a short wait, with the primary's
// wait capped, for an element that renders a beat late.
//
// Only a failure to find (or reach) the element is healed. Once an action has acted on the
// element (a click landed and then its awaited response timed out) nothing is retried: doing it
// again could submit a form twice.
//
// When nothing in the ladder matched, the failure names the primary selector and the whole time
// spent, not the last fallback's short probe (whose "Timeout 2000ms" would mislead).

import { cleanErrorText } from './error-text.ts';

export const FALLBACK_PROBE_MS = 2000;
export const LADDER_RETRY_WAIT_MS = 1500;
export const RETRY_PRIMARY_MAX_MS = 5000;

// Thrown by an action. `landed` is true once the element was acted on.
export class ActionFailed extends Error {
  readonly landed: boolean;
  constructor(message: string, landed: boolean) {
    super(message);
    this.name = 'ActionFailed';
    this.landed = landed;
  }
}

const NOT_FOUND =
  /locator\.waitFor|waiting for locator|intercepts pointer events|not attached|not visible|element is detached|strict mode violation|waiting for .*frame/i;

// Every selector in the ladder, on both passes, failed to find an element.
export class LadderFailure extends ActionFailed {
  constructor(primary: string, ms: number, fallbacks: number) {
    const tried = `${fallbacks} fallback selector${fallbacks === 1 ? '' : 's'} also tried`;
    super(`nothing matched ${primary} within ${(ms / 1000).toFixed(1)} s (${tried}).`, false);
    this.name = 'LadderFailure';
  }
}

export function isNotFound(err: unknown): boolean {
  if (err instanceof ActionFailed && err.landed) return false;
  return NOT_FOUND.test(err instanceof Error ? err.message : String(err));
}

export type LadderResult = { usedSelector?: string; attempts: number; detail?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withFallbacks(
  ladder: { primary: string; fallbacks: readonly string[]; timeoutMs: number },
  attempt: (selector: string, timeoutMs: number) => Promise<void>,
  opts: { now?: () => number } = {},
): Promise<LadderResult> {
  const now = opts.now ?? (() => performance.now());
  const started = now();
  let attempts = 0;
  const pass = async (primaryMs: number): Promise<LadderResult> => {
    attempts += 1;
    try {
      await attempt(ladder.primary, primaryMs);
      return { attempts };
    } catch (err) {
      if (!ladder.fallbacks.length || !isNotFound(err)) throw err;
      let last = err;
      for (const [i, selector] of ladder.fallbacks.entries()) {
        attempts += 1;
        try {
          await attempt(selector, FALLBACK_PROBE_MS);
          return {
            attempts,
            usedSelector: selector,
            detail: `Used fallback selector ${i + 1}: ${selector}`,
          };
        } catch (fallbackErr) {
          last = fallbackErr;
          // A fallback that landed must not be followed by another.
          if (!isNotFound(fallbackErr)) throw fallbackErr;
        }
      }
      throw last;
    }
  };

  try {
    return await pass(ladder.timeoutMs);
  } catch (err) {
    if (!isNotFound(err)) throw err;
    await sleep(LADDER_RETRY_WAIT_MS);
    try {
      return await pass(Math.min(ladder.timeoutMs, RETRY_PRIMARY_MAX_MS));
    } catch (last) {
      if (!isNotFound(last)) throw last;
      if (ladder.fallbacks.length)
        throw new LadderFailure(ladder.primary, now() - started, ladder.fallbacks.length);
      throw cleaned(last);
    }
  }
}

function cleaned(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  const message = cleanErrorText(err.message);
  if (message === err.message) return err;
  return new ActionFailed(message, err instanceof ActionFailed && err.landed);
}
