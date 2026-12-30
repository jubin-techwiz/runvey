import type { ApiDraftHost, BrowserNetworkEntry } from '@runvey/contracts';
import { classifyEntry, isAnalyticsHost } from './filter.ts';

// Which host is "the API". A single-page app on app.example.com usually calls api.example.com, and
// a page host often serves plain JSON (config, translations), so the choice comes from the traffic:
// the host with the most API-like calls (weighted up for writes, credentials and API paths) is
// selected and primary (the environment's base URL applies to it). Analytics hosts come last,
// unselected. Every other host has a variable (baseUrl2, baseUrl3…) used if it is selected.

const API_PATH = /^\/(?:api|rest|graphql|v\d+)(?:\/|$)/i;

const originOf = (url: string): string | undefined => {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
};

function weight(e: BrowserNetworkEntry): number {
  const headers = Object.keys(e.requestHeaders ?? {}).map((h) => h.toLowerCase());
  let path = '';
  try {
    path = new URL(e.url).pathname;
  } catch {}
  const write = e.method.toUpperCase() !== 'GET' ? 2 : 0;
  const credentials =
    headers.includes('authorization') || headers.some((h) => /api[-_]?key|csrf|xsrf/.test(h))
      ? 1
      : 0;
  return 1 + write + credentials + (API_PATH.test(path) ? 1 : 0);
}

export function detectHosts(entries: BrowserNetworkEntry[]): ApiDraftHost[] {
  const seen = new Set<string>();
  const counts = new Map<string, { calls: number; score: number; analytics: boolean }>();
  for (const e of entries) {
    const origin = originOf(e.url);
    if (!origin) continue;
    const verdict = classifyEntry(e, seen);
    const analytics =
      verdict.hiddenReason === 'analytics' || isAnalyticsHost(new URL(origin).hostname);
    if (!verdict.keep && !analytics) continue;
    const cur = counts.get(origin) ?? { calls: 0, score: 0, analytics };
    cur.calls += 1;
    cur.score += weight(e);
    counts.set(origin, cur);
  }
  const real = [...counts.entries()]
    .filter(([, v]) => !v.analytics)
    .sort((a, b) => b[1].score - a[1].score || b[1].calls - a[1].calls);
  const ads = [...counts.entries()].filter(([, v]) => v.analytics);
  return [
    ...real.map(
      ([origin, v], i): ApiDraftHost => ({
        origin,
        calls: v.calls,
        selected: i === 0,
        ...(i === 0 ? {} : { variable: `baseUrl${i + 1}` }),
      }),
    ),
    ...ads.map(
      ([origin, v], i): ApiDraftHost => ({
        origin,
        calls: v.calls,
        selected: false,
        variable: `baseUrl${real.length + i + 1}`,
      }),
    ),
  ];
}

// Where a URL goes in a draft: the primary host → its path (the environment's base URL applies),
// another selected host → {{baseUrlN}}/path, an unselected host → not included.
export function applyHost(
  url: string,
  hosts: ApiDraftHost[],
): { path: string; queryParams: Record<string, string>; host: string; included: boolean } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { path: url, queryParams: {}, host: '', included: false };
  }
  const host = hosts.find((h) => h.origin === u.origin);
  const queryParams: Record<string, string> = {};
  u.searchParams.forEach((v, k) => {
    queryParams[k] = v;
  });
  if (!host?.selected) return { path: u.pathname, queryParams, host: u.origin, included: false };
  const path = host.variable ? `{{${host.variable}}}${u.pathname}` : u.pathname;
  return { path, queryParams, host: u.origin, included: true };
}
