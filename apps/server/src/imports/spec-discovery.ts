import { FetchFailedError, guardedRequest } from '../security/guarded-http.ts';
import type { NetGuard } from '../security/net-guard.ts';

// Fetching a definition URL, and finding the definitions behind a swagger-config or a Swagger UI
// page, so people can paste the docs page they have open rather than hunt for the JSON.
//
// Every request goes through guardedRequest (net guard on each hop, size cap, deadline). Group URLs
// found in a fetched document resolve against that document's URL and must be http(s) and not a
// refused IP literal. One discovery makes at most MAX_FETCHES requests. The regexes that read
// fetched text are fixed, use bounded character classes without nested quantifiers, and run on
// text capped at MAX_PAGE_BYTES, so a hostile page can't make them slow.

export const MAX_SPEC_BYTES = 30 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_GROUPS = 50;
const MAX_FETCHES = 4;

export type FetchedText = { raw: string; contentType: string; finalUrl: string };
export type FoundGroup = { name: string; url: string };
export type FoundGroups = { groups: FoundGroup[]; primaryName: string | null; configUrl: string };

export async function guardedGetText(
  guard: NetGuard,
  url: string,
  maxBytes = MAX_SPEC_BYTES,
): Promise<FetchedText> {
  const res = await guardedRequest(guard, url, {
    maxBytes,
    overflow: 'error',
    headers: {
      Accept: 'application/json, application/yaml, text/yaml, text/html;q=0.8, */*;q=0.5',
    },
  });
  if (res.status < 200 || res.status > 299) {
    throw new FetchFailedError(`${new URL(res.finalUrl).host} answered ${res.status}.`);
  }
  const contentType = res.headers['content-type'];
  return {
    raw: res.body.toString('utf8'),
    contentType: typeof contentType === 'string' ? contentType : '',
    finalUrl: res.finalUrl,
  };
}

const clean = (value: unknown, max: number): string =>
  String(value ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);

// A URL from a fetched document, resolved against it; null unless http(s) and allowed.
function resolveHttp(guard: NetGuard, raw: unknown, base: string): string | null {
  const text = clean(raw, 2048);
  if (!text) return null;
  try {
    const u = new URL(text, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    guard.assertUrlAllowed(u.toString());
    return u.toString();
  } catch {
    return null;
  }
}

function tryJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

class GroupList {
  readonly groups: FoundGroup[] = [];
  add(name: unknown, url: string | null): void {
    if (!url || this.groups.length >= MAX_GROUPS || this.groups.some((g) => g.url === url)) return;
    this.groups.push({ name: clean(name, 200) || url, url });
  }
}

// Groups from a swagger-config object (urls[] or a single url) or a /swagger-resources array.
function groupsFromConfig(
  guard: NetGuard,
  doc: unknown,
  base: string,
): { groups: FoundGroup[]; primaryName: string | null; configUrl: string | null } {
  const list = new GroupList();
  if (Array.isArray(doc)) {
    for (const r of doc)
      if (isRecord(r)) list.add(r.name, resolveHttp(guard, r.url ?? r.location, base));
    return { groups: list.groups, primaryName: null, configUrl: null };
  }
  if (!isRecord(doc)) return { groups: [], primaryName: null, configUrl: null };
  if (Array.isArray(doc.urls)) {
    for (const r of doc.urls) if (isRecord(r)) list.add(r.name, resolveHttp(guard, r.url, base));
  }
  // A lone "url" counts only in a real swagger-config, which has these keys beside it.
  const isConfig = ['configUrl', 'validatorUrl', 'oauth2RedirectUrl', 'urls.primaryName'].some(
    (k) => k in doc,
  );
  if (list.groups.length === 0 && isConfig && typeof doc.url === 'string' && doc.url) {
    list.add(doc.url, resolveHttp(guard, doc.url, base));
  }
  return {
    groups: list.groups,
    primaryName: clean(doc['urls.primaryName'], 200) || null,
    configUrl: typeof doc.configUrl === 'string' ? resolveHttp(guard, doc.configUrl, base) : null,
  };
}

// Fixed, linear patterns: bounded classes, no nested quantifiers.
const RE_CONFIG_URL = /["']?configUrl["']?\s{0,20}:\s{0,20}["']([^"'\r\n]{1,2048})["']/;
const RE_INITIALIZER =
  /<script[^>]{0,500}?\ssrc\s{0,5}=\s{0,5}["']([^"'<>\r\n]{0,1800}swagger-initializer\.js[^"'<>\r\n]{0,200})["']/i;
const RE_URLS_BLOCK = /\burls\s{0,20}:\s{0,20}\[([^\]]{0,20000})\]/;
const RE_OBJECT = /\{([^{}]{0,2000})\}/g;
const RE_URL_FIELD = /\burl["']?\s{0,20}:\s{0,20}["']([^"'\r\n]{1,2048})["']/;
const RE_NAME_FIELD = /\bname["']?\s{0,20}:\s{0,20}["']([^"'\r\n]{1,200})["']/;
const RE_SINGLE_URL = /(?:^|[\s,{])url\s{0,20}:\s{0,20}["']([^"'\r\n]{1,2048})["']/m;

// What a Swagger UI page or its initializer script points at: a configUrl, inline urls[], or one url.
function scanScript(
  guard: NetGuard,
  text: string,
  base: string,
): { configUrl: string | null; groups: FoundGroup[] } {
  const cfg = RE_CONFIG_URL.exec(text);
  const configUrl = cfg ? resolveHttp(guard, cfg[1], base) : null;
  if (!text.includes('SwaggerUIBundle')) return { configUrl, groups: [] };
  const list = new GroupList();
  const block = RE_URLS_BLOCK.exec(text);
  for (const m of block?.[1]?.matchAll(RE_OBJECT) ?? []) {
    const fields = m[1] ?? '';
    const u = RE_URL_FIELD.exec(fields);
    list.add(RE_NAME_FIELD.exec(fields)?.[1], u ? resolveHttp(guard, u[1], base) : null);
  }
  if (!configUrl && list.groups.length === 0) {
    const single = RE_SINGLE_URL.exec(text);
    list.add(null, single ? resolveHttp(guard, single[1], base) : null);
  }
  return { configUrl, groups: list.groups };
}

const looksLikeHtml = (raw: string, contentType: string) =>
  /html/i.test(contentType) || /^\s{0,200}</.test(raw.slice(0, 300));

// The definitions a non-definition document points at, or null. first is the document already
// fetched from url, so it isn't downloaded twice. Understood: a swagger-config (urls[], url,
// configUrl), a /swagger-resources array, and a Swagger UI page (inline config, its
// swagger-initializer.js, else the conventional /v3/api-docs/swagger-config).
export async function discoverSpecGroups(
  guard: NetGuard,
  url: string,
  first: FetchedText,
): Promise<FoundGroups | null> {
  let fetches = 1;
  const fetchMore = async (u: string): Promise<FetchedText | null> => {
    if (fetches >= MAX_FETCHES) return null;
    fetches++;
    try {
      return await guardedGetText(guard, u, MAX_PAGE_BYTES);
    } catch {
      return null;
    }
  };
  const fromConfigDoc = async (
    doc: unknown,
    base: string,
    depth: number,
  ): Promise<FoundGroups | null> => {
    const c = groupsFromConfig(guard, doc, base);
    if (c.groups.length > 0)
      return { groups: c.groups, primaryName: c.primaryName, configUrl: base };
    if (c.configUrl && c.configUrl !== base && depth < 1) {
      const next = await fetchMore(c.configUrl);
      const parsed = next ? tryJson(next.raw) : undefined;
      if (next && parsed !== undefined) return fromConfigDoc(parsed, next.finalUrl, depth + 1);
    }
    return null;
  };

  const base = first.finalUrl || url;
  if (first.raw.length > MAX_PAGE_BYTES) return null;
  const json = tryJson(first.raw);
  if (json !== undefined) return fromConfigDoc(json, base, 0);
  if (!looksLikeHtml(first.raw, first.contentType)) return null;

  // A Swagger UI page: inline configuration first, then its initializer script, whose relative
  // URLs are relative to the page.
  let found = scanScript(guard, first.raw, base);
  if (!found.configUrl && found.groups.length === 0) {
    const src = RE_INITIALIZER.exec(first.raw);
    const scriptUrl = src ? resolveHttp(guard, src[1], base) : null;
    const script = scriptUrl ? await fetchMore(scriptUrl) : null;
    if (script) found = scanScript(guard, script.raw, base);
  }
  if (found.groups.length > 0) return { groups: found.groups, primaryName: null, configUrl: base };
  const configUrl =
    found.configUrl ??
    (/swagger-ui/i.test(new URL(base).pathname)
      ? new URL('/v3/api-docs/swagger-config', base).toString()
      : null);
  if (!configUrl) return null;
  const cfg = await fetchMore(configUrl);
  const parsed = cfg ? tryJson(cfg.raw) : undefined;
  return cfg && parsed !== undefined ? fromConfigDoc(parsed, cfg.finalUrl, 1) : null;
}
