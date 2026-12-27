import { isHostAllowed } from './credential-hosts.ts';

// Secret variables must not become a way to hand credentials to a host nobody configured. The
// host check on default headers doesn't cover a request that writes
// "Authorization: Bearer {{token}}" itself and targets https://evil.example.
//
// So callers interpolate with secret variables swapped for opaque markers, and once the real target
// is known the markers become the real values (trusted host) or nothing (any other host).

// Private-use code points: printable, valid inside JSON strings, and never part of real text.
const OPEN = '\uE000S';
const CLOSE = '\uE001';
const MARKER = /\uE000S(\d+)\uE001/g;

export type SecretMarkers = Map<string, { name: string; value: string }>;

export function protectSecretVariables(
  ctx: Record<string, unknown>,
  isSecret: (name: string, value: string) => boolean,
): { ctx: Record<string, unknown>; markers: SecretMarkers } {
  const markers: SecretMarkers = new Map();
  const out: Record<string, unknown> = { ...ctx };
  let i = 0;
  for (const [name, value] of Object.entries(ctx)) {
    if (typeof value !== 'string' || value === '' || !isSecret(name, value)) continue;
    const marker = `${OPEN}${i++}${CLOSE}`;
    markers.set(marker, { name, value });
    out[name] = marker;
  }
  return { ctx: out, markers };
}

const hasMarker = (s: string) => s.includes(OPEN);

// Replaces markers in every string (keys included): restore puts the values back, strip removes them.
function replaceDeep<T>(value: T, markers: SecretMarkers, mode: 'restore' | 'strip'): T {
  const sub = (s: string) =>
    hasMarker(s)
      ? s.replace(MARKER, (m) => (mode === 'restore' ? (markers.get(m)?.value ?? '') : ''))
      : s;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return sub(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [sub(k), walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}

export type MarkedRequest = { url: string };

export type MarkerOutcome<R> = {
  request: R;
  warnings: string[];
  // Secret variables that were not sent because the target host isn't trusted.
  withheld: string[];
  // The secret values actually sent, for masking echoes in the response.
  sent: string[];
};

// Resolves the markers against the request's real target. credentialHosts undefined means nothing
// is bound (trusted); [] means an environment with no configured host (nothing is trusted).
export function applySecretMarkers<R extends MarkedRequest>(
  request: R,
  markers: SecretMarkers,
  policy: {
    // One list for every secret, or per secret: each record's secrets go only to its own hosts.
    credentialHosts:
      | readonly string[]
      | undefined
      | ((name: string) => readonly string[] | undefined);
  },
): MarkerOutcome<R> {
  const serialised = JSON.stringify(request);
  const used = [...markers.entries()].filter(([m]) => serialised.includes(m));
  if (used.length === 0) return { request, warnings: [], withheld: [], sent: [] };
  const hostPart = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(request.url)?.[1] ?? '';
  const cleanUrl = replaceDeep(request.url, markers, 'strip');
  const hostsFor = policy.credentialHosts;
  const isTrusted = (name: string) => {
    const hosts = typeof hostsFor === 'function' ? hostsFor(name) : hostsFor;
    return !hasMarker(hostPart) && (hosts === undefined || isHostAllowed(cleanUrl, hosts));
  };
  // Markers left out of `allowed` are stripped by the restore pass.
  const allowed: SecretMarkers = new Map(used.filter(([, v]) => isTrusted(v.name)));
  const restored = replaceDeep(request, allowed, 'restore');
  const sent = [...allowed.values()].map((v) => v.value);
  if (allowed.size === used.length) return { request: restored, warnings: [], withheld: [], sent };
  let host = cleanUrl;
  try {
    host = new URL(cleanUrl).host;
  } catch {}
  const withheld = [...new Set(used.filter(([m]) => !allowed.has(m)).map(([, v]) => v.name))];
  return {
    request: restored,
    withheld,
    sent,
    warnings: [
      `${host || 'This host'} is not one of this environment's configured hosts, so the secret ${
        withheld.length === 1 ? 'variable' : 'variables'
      } ${withheld.map((n) => `{{${n}}}`).join(', ')} ${withheld.length === 1 ? 'was' : 'were'} not included. ` +
        "If that host is intended, make it the environment's base URL or add it to the trusted hosts.",
    ],
  };
}
