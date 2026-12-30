import type { BrowserExtract, BrowserNetworkEntry, ProposedExtract } from '@runvey/contracts';

// Extracts proposed from what the recording's browser saw: tokens in the app's JSON responses,
// cookies the app set that look meaningful, and ids in the page addresses it visited. Each becomes
// a variable later steps can use.

const ASSET = /\.(js|mjs|ts|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp)(\?|$)/i;
const VENDOR = /@|\/node_modules\/|\/deps\/|\/vite\//;
const API_TYPES = new Set(['fetch', 'xhr']);
const TOKEN_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  'auth_token',
  'jwt',
  'bearer',
  'session_token',
]);
// Cookies that are framework plumbing rather than the app's own.
const PLUMBING_COOKIE = /AUTH_SESSION|KEYCLOAK|^KC_|^_ga|^_gid|^_fbp|^__cf|^AWSALB/i;
const PATH_ID = [
  /\/([a-z][a-z_-]*)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\/|$|\?)/i,
  /\/([a-z][a-z_-]*)\/(\d{4,})(?=\/|$|\?)/i,
];

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

const isAsset = (url: string) => ASSET.test(url) || VENDOR.test(url);

// A call the page's own code made (fetch or XMLHttpRequest), not a page, image or script.
export const isApiCall = (e: BrowserNetworkEntry) =>
  API_TYPES.has(e.resourceType ?? '') && !isAsset(e.url);

// "accessToken" and "access-token" are "access_token".
const snake = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase();

const singular = (word: string) =>
  word.endsWith('ies')
    ? `${word.slice(0, -3)}y`
    : word.endsWith('s') && !word.endsWith('ss')
      ? word.slice(0, -1)
      : word;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function json(entry: BrowserNetworkEntry): unknown {
  const type = entry.responseHeaders?.['content-type'] ?? '';
  if (!entry.responseBody || !/json/i.test(type)) return undefined;
  try {
    return JSON.parse(entry.responseBody);
  } catch {
    return undefined;
  }
}

// Token-named string fields, four levels deep at most, with the JSON path that reaches each.
function tokensIn(
  value: unknown,
  path: string,
  found: Array<{ key: string; path: string }>,
  depth = 0,
) {
  if (depth > 4 || !value || typeof value !== 'object' || Array.isArray(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const here = /^[A-Za-z_$][\w$]*$/.test(key)
      ? `${path}.${key}`
      : `${path}[${JSON.stringify(key)}]`;
    if (TOKEN_KEYS.has(snake(key)) && typeof child === 'string' && child.length > 8) {
      found.push({ key, path: here });
    }
    tokensIn(child, here, found, depth + 1);
  }
}

export function detectExtracts(
  network: readonly BrowserNetworkEntry[],
  // The page addresses the recording visited, for ids.
  pages: readonly string[] = [],
): ProposedExtract[] {
  const proposals: ProposedExtract[] = [];
  const variables = new Set<string>();
  const add = (kind: ProposedExtract['kind'], label: string, extract: BrowserExtract) => {
    if (variables.has(extract.variable)) return;
    variables.add(extract.variable);
    proposals.push({
      id: `extract-${kind}-${extract.variable}`,
      label,
      detected: true,
      kind,
      extract,
    });
  };

  for (const entry of network) {
    if (isAsset(entry.url) || !entry.status || entry.status < 200 || entry.status >= 300) continue;
    const path = pathOf(entry.url);
    const found: Array<{ key: string; path: string }> = [];
    tokensIn(json(entry), '$', found);
    for (const token of found) {
      const variable = snake(token.key);
      add('token', `${variable} from ${entry.method.toUpperCase()} ${path}`, {
        variable,
        source: 'response',
        urlContains: path,
        jsonPath: token.path,
        from: 'body',
      });
    }
    for (const name of entry.cookies?.set ?? []) {
      if (!name || PLUMBING_COOKIE.test(name)) continue;
      add('cookie', `The ${name} cookie`, {
        variable: snake(name),
        source: 'cookie',
        cookieName: name,
      });
    }
  }

  for (const url of pages) {
    const path = pathOf(url);
    for (const re of PATH_ID) {
      const m = re.exec(path);
      if (!m?.[1]) continue;
      const resource = m[1].replace(/-/g, '_');
      const variable = `${singular(resource)}_id`;
      // The id is the first group, so the extract reads exactly the id.
      const shape = re === PATH_ID[0] ? '[0-9a-f-]{36}' : '\\d{4,}';
      add('path-id', `The ${singular(resource)} id in the page address`, {
        variable,
        source: 'url',
        regex: `/${escapeRegex(m[1])}/(${shape})`,
      });
      break;
    }
  }
  return proposals;
}
