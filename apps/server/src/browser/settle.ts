import type { BrowserContext, Page, Request } from 'playwright-core';

// Waits until a page is quiet enough to act on again, before an interactive action:
// - network-quiet: no requests in flight (requests open longer than 10 s are ignored, so a page
//   that long-polls still settles; WebSockets and event streams never count);
// - DOM-quiet: no DOM changes for a moment, seen by a MutationObserver put in the page.
//
// full (after click, select, navigate): network-quiet with a short quiet buffer, then DOM-quiet.
// light (after fill, type, check, uncheck): requests in flight only, then a short DOM-quiet.
// instant: requests in flight only; nothing else.
//
// Every kind is capped and gives up quietly at the cap: settle can slow an action, never fail it.
// Playwright's `networkidle` isn't used: it only applies to page loads and never ends on pages
// that poll.

export type SettleKind = 'full' | 'light' | 'instant';

const NETWORK_QUIET_MS = 500;
const DOM_QUIET_MS = 300;
const LIGHT_DOM_QUIET_MS = 120;
const LONG_REQUEST_IGNORE_MS = 10_000;
const CAP_MS: Record<SettleKind, number> = { full: 5000, light: 600, instant: 4000 };

type Tracker = { inFlight: Map<Request, number>; lastChange: number };
const trackers = new WeakMap<BrowserContext, Tracker>();

// Starts counting a context's requests (once per context). Call it when the context opens, so
// requests already in flight at the first settle are known.
export function trackRequests(context: BrowserContext): Tracker {
  const existing = trackers.get(context);
  if (existing) return existing;
  const tracker: Tracker = { inFlight: new Map(), lastChange: Date.now() };
  trackers.set(context, tracker);
  context.on('request', (req) => {
    const kind = req.resourceType();
    if (kind === 'websocket' || kind === 'eventsource') return;
    tracker.inFlight.set(req, Date.now());
    tracker.lastChange = Date.now();
  });
  const done = (req: Request) => {
    if (tracker.inFlight.delete(req)) tracker.lastChange = Date.now();
  };
  context.on('requestfinished', done);
  context.on('requestfailed', done);
  return tracker;
}

const busy = (tracker: Tracker): number => {
  const now = Date.now();
  let n = 0;
  for (const startedAt of tracker.inFlight.values()) {
    if (now - startedAt < LONG_REQUEST_IGNORE_MS) n += 1;
  }
  return n;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Milliseconds since the page's DOM last changed. The first call installs the observer and
// starts "quiet", so a fresh page doesn't pay for a change that never happened.
const MUTATION_PROBE = `(() => {
  const w = window;
  if (!w.__runveySettle) {
    w.__runveyLastMutation = Date.now() - 10000;
    w.__runveySettle = new MutationObserver(() => { w.__runveyLastMutation = Date.now(); });
    w.__runveySettle.observe(document.documentElement || document, {
      childList: true, subtree: true, attributes: true, characterData: true,
    });
  }
  return Date.now() - w.__runveyLastMutation;
})()`;

export async function settle(page: Page, kind: SettleKind): Promise<void> {
  try {
    if (page.isClosed()) return;
    const tracker = trackRequests(page.context());
    const deadline = Date.now() + CAP_MS[kind];
    const left = () => deadline - Date.now();

    while (left() > 0) {
      if (busy(tracker) === 0) {
        if (kind !== 'full') break;
        const since = Date.now() - tracker.lastChange;
        if (since >= NETWORK_QUIET_MS) break;
        await sleep(Math.min(NETWORK_QUIET_MS - since, left()));
        continue;
      }
      await sleep(Math.min(100, left()));
    }
    if (kind === 'instant') return;

    const quietMs = kind === 'light' ? LIGHT_DOM_QUIET_MS : DOM_QUIET_MS;
    while (left() > 0) {
      const since = (await page.evaluate(MUTATION_PROBE)) as number;
      if (since >= quietMs) return;
      await sleep(Math.min(Math.max(quietMs - since, 20), left()));
    }
  } catch {
    // The page navigated or closed while we looked: go on; the action's own wait takes over.
  }
}
