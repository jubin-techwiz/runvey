// Selector healing. When an action's selector finds nothing, its recorded fallback selectors are
// tried in order, each with a short probe: they catch "the page changed", not "the page is slow".
// If every one fails, the whole ladder is tried once more after a short wait, with the primary's
// wait capped, for an element that renders a beat late.
//
// Only a failure to find (or reach) the element is healed. Once an action has acted on the
// element (a click landed and then its awaited response timed out) nothing is retried: doing it
// again could submit a form twice.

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

export function isNotFound(err: unknown): boolean {
  if (err instanceof ActionFailed && err.landed) return false;
  return NOT_FOUND.test(err instanceof Error ? err.message : String(err));
}

export type LadderResult = { usedSelector?: string; attempts: number; detail?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withFallbacks(
  ladder: { primary: string; fallbacks: readonly string[]; timeoutMs: number },
  attempt: (selector: string, timeoutMs: number) => Promise<void>,
): Promise<LadderResult> {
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
    return pass(Math.min(ladder.timeoutMs, RETRY_PRIMARY_MAX_MS));
  }
}
