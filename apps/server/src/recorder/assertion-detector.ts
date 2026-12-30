import type { BrowserAction, BrowserNetworkEntry, ProposedAssertion } from '@runvey/contracts';

// Checks proposed from a recording:
//   - a URL check after each navigation to a page of the app's own (not its home page, and not a
//     sign-in or callback address, which change every time);
//   - an API status check for each POST, PUT or PATCH of the app's that succeeded: on replay, the
//     same call must succeed again. It goes straight after the click that sent it, where its wait
//     is armed before the click. Analytics and telemetry calls are never proposed: they fire when
//     they like, and headless runs often block them.

const ASSET = /\.(js|mjs|ts|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp)(\?|$)/i;
const VENDOR = /@|\/node_modules\/|\/deps\/|\/vite\//;
const ANALYTICS =
  /\/collect|\/g\/collect|\/wa\/|\/beacon|\/pixel|analytics\.|hotjar\.|mixpanel\.|segment\.(io|com)|amplitude\.|fbevents|doubleclick\.net|google-analytics|googletagmanager|\.gif\?/i;
// A short path under a first segment of three characters or fewer (/wa/ping, /g/collect) is a
// tracker's, not a resource. /api/… is the app's own.
const SHORT_SEGMENT = /^\/(?!api(\/|$))[a-z0-9_-]{1,3}(\/[^/]*)?$/i;
const TELEMETRY =
  /^\/(events|tracking|track|analytics|telemetry|metrics|stats|ping|heartbeat|hitcount)(\/.*)?$/i;
const SIGN_IN = /\/(login|auth|realms|openid|keycloak|callback|token)(\/|$|\?)|code=/i;
// Ids differ between accounts and runs.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const CHECKED = new Set(['POST', 'PUT', 'PATCH']);

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

const isTracking = (url: string, path: string) =>
  ANALYTICS.test(url) || SHORT_SEGMENT.test(path) || TELEMETRY.test(path);

export function detectAssertions(
  actions: readonly BrowserAction[],
  network: readonly BrowserNetworkEntry[],
): ProposedAssertion[] {
  const proposals: ProposedAssertion[] = [];

  const pages = new Set<string>();
  actions.forEach((action, index) => {
    if (action.type !== 'navigate') return;
    const path = pathOf(action.url);
    if (path === '/' || path === '' || SIGN_IN.test(action.url) || pages.has(path)) return;
    pages.add(path);
    const quoted = JSON.stringify(path);
    proposals.push({
      id: `assertion-url-${path}`,
      label: `The address is ${path}`,
      detected: true,
      kind: 'url-check',
      action: {
        type: 'evaluate',
        expression: `if (!location.pathname.includes(${quoted})) throw new Error('Expected the address to include ' + ${quoted} + ', but it is ' + location.pathname)`,
      },
      insertAfterIndex: index,
    });
  });

  const calls = new Set<string>();
  for (const entry of network) {
    const method = entry.method.toUpperCase();
    if (!CHECKED.has(method) || !entry.status || entry.status < 200 || entry.status >= 300)
      continue;
    if (ASSET.test(entry.url) || VENDOR.test(entry.url)) continue;
    const path = pathOf(entry.url);
    if (
      path.length <= 1 ||
      isTracking(entry.url, path) ||
      SIGN_IN.test(entry.url) ||
      UUID.test(path)
    ) {
      continue;
    }
    const key = `${method} ${path}`;
    if (calls.has(key)) continue;
    calls.add(key);
    const sender = actions.findIndex((a) => a.type === 'click' && a.awaitResponse === key);
    proposals.push({
      id: `assertion-api-${key}`,
      label: `${key} answers ${entry.status}`,
      detected: true,
      kind: 'api-status',
      action: { type: 'waitForResponse', urlContains: path, timeoutMs: 10_000 },
      insertAfterIndex: sender >= 0 ? sender : -1,
    });
  }
  return proposals;
}
