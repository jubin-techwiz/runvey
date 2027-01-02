import { interpolateString } from '../util/interpolate.ts';
import { isSensitiveName } from './redact.ts';

// Environment and source credentials (Authorization, API keys, cookies) belong to the hosts they
// were configured for. A request can name any host: an imported or AI-written request to
// https://evil.example would otherwise carry the environment's real credentials. So default
// credential headers are attached only when the target is one of the configured hosts (base URLs)
// or listed under the environment's trusted hosts.

export type HostPattern = {
  hostname: string;
  // null means any port.
  port: string | null;
  // "*.example.com" matches subdomains of example.com.
  wildcard: boolean;
};

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

export function parsePattern(raw: string): HostPattern | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const wildcard = text.startsWith('*.');
  const candidate = wildcard ? text.slice(2) : text;
  try {
    // A full URL, "host", or "host:port".
    const fullUrl = HAS_SCHEME.test(candidate);
    const u = new URL(fullUrl ? candidate : `http://${candidate}`);
    const explicitPort = fullUrl || /:\d+(\/|$)/.test(candidate);
    // In a full URL the port is part of the identity; URL hides default ports, so recover them.
    const port = explicitPort
      ? u.port || (u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : '')
      : null;
    return { hostname: u.hostname, port: port || null, wildcard };
  } catch {
    return null;
  }
}

function targetOf(url: string): { hostname: string; port: string } | null {
  try {
    const u = new URL(url);
    return {
      hostname: u.hostname.toLowerCase(),
      port: u.port || (u.protocol === 'https:' ? '443' : '80'),
    };
  } catch {
    return null;
  }
}

export function isHostAllowed(url: string, patterns: readonly string[]): boolean {
  const t = targetOf(url);
  if (!t) return false;
  return patterns.some((raw) => {
    const p = parsePattern(raw);
    if (!p) return false;
    const nameOk = p.wildcard ? t.hostname.endsWith(`.${p.hostname}`) : t.hostname === p.hostname;
    return nameOk && (p.port === null || p.port === t.port);
  });
}

export type CredentialScope = {
  // serviceUrls: each API's URL and each web app's URL in the environment. The environment's own
  // credentials may go to any of its services.
  environment?: {
    baseUrl?: string | null;
    serviceUrls?: readonly string[];
    trustedHosts?: readonly string[];
  };
  // An environment's settings for one API: their credentials go only to that API's URL there.
  apiRow?: { baseUrl: string };
  source?: {
    serviceBaseUrl?: string | null;
    serviceBaseUrlConfirmed?: boolean;
    // The base URL found in the imported definition. Trusted only for that source's own
    // credentials, which arrived in the same file: never for an environment's.
    detectedBaseUrl?: string | null;
  };
  // Environment and source variables only: never request-level values, which could come from an
  // imported file and redefine {{subdomain}} to make an attacker's host trusted.
  vars: Record<string, unknown>;
};

// Hosts that may receive this environment's and source's credentials. undefined when neither is
// involved (nothing stored to protect); [] when one is but no host is configured (trust nothing).
// A source base URL seeded from an imported definition is not trusted until a user confirms it,
// because servers[0].url in an imported file is text anyone could have written.
export function credentialHostsFor(scope: CredentialScope): string[] | undefined {
  const { environment, source, apiRow, vars } = scope;
  if (!environment && !source && !apiRow) return undefined;
  return [
    environment?.baseUrl,
    ...(environment?.serviceUrls ?? []),
    apiRow?.baseUrl,
    source && source.serviceBaseUrlConfirmed !== false ? source.serviceBaseUrl : undefined,
    source?.detectedBaseUrl,
    ...(environment?.trustedHosts ?? []),
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => interpolateString(v, vars).trim())
    .filter((v) => v !== '' && parsePattern(v) !== null);
}

// The hosts an environment's own credentials may go to: its fallback base URL, each API's URL and
// each web app's URL in it, and its trusted hosts. Requests and browser steps both use this.
export function environmentCredentialHosts(
  env: {
    baseUrl?: string | null;
    trustedHosts?: readonly string[];
    apis: ReadonlyArray<{ baseUrl: string }>;
    webApps: ReadonlyArray<{ url: string }>;
  },
  vars: Record<string, unknown>,
): string[] {
  return (
    credentialHostsFor({
      environment: {
        baseUrl: env.baseUrl ?? null,
        serviceUrls: [...env.apis.map((a) => a.baseUrl), ...env.webApps.map((w) => w.url)],
        trustedHosts: env.trustedHosts ?? [],
      },
      vars,
    }) ?? []
  );
}

export type GuardedDefaults = {
  defaults: Record<string, string> | undefined;
  warnings: string[];
  // Set when credentials were held back: the host they were not sent to.
  withheldFor?: string;
};

// Drops credential-looking default headers when the target is not a trusted host. Headers written
// on the request itself are the caller's explicit choice and are never touched.
export function guardDefaultCredentials(
  url: string,
  defaults: Record<string, string> | undefined,
  trustedHosts: readonly string[] | undefined,
  owner: 'environment' | 'API' = 'environment',
): GuardedDefaults {
  if (!defaults || !trustedHosts || isHostAllowed(url, trustedHosts))
    return { defaults, warnings: [] };
  const kept: Record<string, string> = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(defaults)) {
    if (v && isSensitiveName(k)) dropped.push(k);
    else kept[k] = v;
  }
  if (dropped.length === 0) return { defaults, warnings: [] };
  let host = url;
  try {
    host = new URL(url).host;
  } catch {}
  return {
    defaults: kept,
    withheldFor: host,
    warnings: [
      owner === 'API'
        ? `${host} is not this API's own host, so the credentials imported with it (${dropped.join(', ')}) were not sent there. ` +
          'Add the credentials to the environment instead, or write the header on the request.'
        : `${host} is not one of this environment's configured hosts, so its credentials (${dropped.join(', ')}) were not sent there. ` +
          "If that host is intended, make it the environment's base URL or add it to the trusted hosts.",
    ],
  };
}
