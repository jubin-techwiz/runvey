import type { ApiDraftCall, BrowserNetworkEntry } from '@runvey/contracts';

type HiddenReason = NonNullable<ApiDraftCall['hiddenReason']>;

// Which captured requests belong in a draft, and why the others are hidden (they stay listed
// under "Show hidden"). Ported from Stitch. To recognise another analytics service, add its host
// to ANALYTICS_HOSTS or a path word to ANALYTICS_PATHS, with a case in test/api-draft/build.test.ts.

const ANALYTICS_HOSTS =
  /(^|\.)(google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|segment\.(io|com)|hotjar\.com|sentry\.io|datadoghq\.(com|eu)|browser-intake-datadoghq\.com|mixpanel\.com|amplitude\.com|intercom\.io|fullstory\.com|clarity\.ms|nr-data\.net|newrelic\.com|connect\.facebook\.net|heapanalytics\.com|logrocket\.(com|io))$/i;
const ANALYTICS_PATHS = /\/(collect|beacon|telemetry|analytics|rum|track)(\/|\?|$)/i;
const ASSET_URL =
  /\.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp|avif|mp4|webm)(\?|$)/i;

export const isAnalyticsHost = (host: string): boolean => ANALYTICS_HOSTS.test(host);

const parse = (url: string): URL | undefined => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

export type Verdict = { keep: boolean; hiddenReason?: HiddenReason };

// `seen` carries the GETs kept so far: pass one set through the whole log, in order. The same
// GET again is polling; two POSTs are two calls.
export function classifyEntry(e: BrowserNetworkEntry, seen: Set<string>): Verdict {
  const url = parse(e.url);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:'))
    return { keep: false, hiddenReason: 'non-http' };
  const method = e.method.toUpperCase();
  if (method === 'OPTIONS') return { keep: false, hiddenReason: 'preflight' };
  if (isAnalyticsHost(url.hostname) || ANALYTICS_PATHS.test(url.pathname))
    return { keep: false, hiddenReason: 'analytics' };
  if (e.resourceType) {
    if (e.resourceType !== 'fetch' && e.resourceType !== 'xhr')
      return { keep: false, hiddenReason: 'asset' };
  } else {
    // No resource type: a JSON or XML answer for a URL that isn't a file is an API call.
    const type = e.responseHeaders?.['content-type'] ?? '';
    if (ASSET_URL.test(url.pathname) || !/json|xml/i.test(type))
      return { keep: false, hiddenReason: 'asset' };
  }
  if (method === 'GET') {
    const key = `GET ${e.url}`;
    if (seen.has(key)) return { keep: false, hiddenReason: 'duplicate' };
    seen.add(key);
  }
  return { keep: true };
}
