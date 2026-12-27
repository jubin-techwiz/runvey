import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { HttpError } from '../errors.ts';

// Outbound request policy. Runvey sends HTTP requests to URLs that come from users, imported
// definitions, tests and AI output, so on its own it would be a proxy into whatever network it runs
// in. This module is the one place that decides where it may connect.
//
//   Always refused: non-http(s) schemes; cloud-metadata and link-local addresses (169.254.0.0/16,
//                   fe80::/10, fd00:ec2::254, 100.100.100.200); unspecified (0.0.0.0/8, ::);
//                   multicast and reserved ranges.
//   By policy:      loopback and private networks (127/8, 10/8, 172.16/12, 192.168/16, 100.64/10,
//                   fc00::/7) when blockPrivateNetworks is on, except allowlisted host names.
//
// The check runs where it can't be bypassed: on the resolved address at connect time (a custom
// lookup on the agents, which also covers every redirect hop and DNS rebinding), plus a check of IP
// literals before the request, because Node skips lookup for those.

export type NetPolicy = {
  blockPrivateNetworks: boolean;
  // Host names that may reach private addresses while those are blocked: exact, or "*.suffix".
  allowedPrivateHosts: readonly string[];
  maxResponseBytes: number;
};

export class BlockedDestinationError extends HttpError {
  constructor(message: string) {
    super(400, 'BLOCKED_DESTINATION', message);
    this.name = 'BlockedDestinationError';
  }
}

export type Verdict = { blocked: false } | { blocked: true; reason: string };
const OK: Verdict = { blocked: false };

function parseV4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

// 16 bytes for any IPv6 text form (including ::, and an embedded IPv4 tail); null if malformed.
function parseV6(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0] ?? '';
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4?.[1]) {
    const o = parseV4(v4[1]);
    if (!o) return null;
    const [a = 0, b = 0, c = 0, d = 0] = o;
    text = `${text.slice(0, -v4[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = Number.parseInt(g, 16);
    bytes.push(n >> 8, n & 255);
  }
  return bytes;
}

const stripBrackets = (h: string) => h.replace(/^\[|\]$/g, '');

export type NetGuard = {
  readonly policy: NetPolicy;
  readonly maxResponseBytes: number;
  // Verdict for one resolved address. host is the name it came from, for the private allowlist.
  checkIp(ip: string, host?: string, strict?: boolean): Verdict;
  // Scheme and IP-literal check before a request. Returns the parsed URL.
  assertUrlAllowed(raw: string, opts?: { strict?: boolean }): URL;
  // The pre-flight check plus DNS resolution, for clients that can't take a custom lookup (fetch).
  assertUrlResolvesSafely(raw: string, opts?: { strict?: boolean }): Promise<void>;
  makeGuardedLookup(strict?: boolean): net.LookupFunction;
  // Shared agents with the guarded lookup.
  readonly agents: { http: http.Agent; https: https.Agent; httpsInsecure: https.Agent };
  // Keep-alive agents for one load test; destroy() them when it ends.
  createGuardedAgents(opts: { maxSockets: number }): {
    http: http.Agent;
    https: https.Agent;
    httpsInsecure: https.Agent;
  };
};

export function createNetGuard(policy: NetPolicy): NetGuard {
  const allowed = policy.allowedPrivateHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  const isAllowedPrivateHost = (host: string) => {
    const h = host.toLowerCase();
    return allowed.some((p) => (p.startsWith('*.') ? h.endsWith(p.slice(1)) : h === p));
  };

  const privateVerdict = (label: string, host: string | undefined, strict: boolean): Verdict =>
    strict || (policy.blockPrivateNetworks && !(host && isAllowedPrivateHost(host)))
      ? {
          blocked: true,
          reason: `${label} address: private and loopback networks are not allowed here${
            strict ? '' : ' (RUNVEY_BLOCK_PRIVATE_NETWORKS)'
          }`,
        }
      : OK;

  const checkV4 = (o: number[], host: string | undefined, strict: boolean): Verdict => {
    const [a = 0, b = 0, c = 0, d = 0] = o;
    if (a === 169 && b === 254) {
      return { blocked: true, reason: 'link-local or cloud-metadata address (169.254.0.0/16)' };
    }
    if (a === 100 && b === 100 && c === 100 && d === 200) {
      return { blocked: true, reason: 'cloud-metadata address (100.100.100.200)' };
    }
    if (a === 0) return { blocked: true, reason: 'unspecified address (0.0.0.0/8)' };
    if (a >= 224) return { blocked: true, reason: 'multicast or reserved address' };
    if (a === 127) return privateVerdict('loopback', host, strict);
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return privateVerdict('private-network', host, strict);
    }
    return OK;
  };

  const checkIp = (ip: string, host?: string, strict = false): Verdict => {
    const bare = stripBrackets(ip);
    const v4 = net.isIPv4(bare) ? parseV4(bare) : null;
    if (v4) return checkV4(v4, host, strict);
    const b = parseV6(bare);
    if (!b) return { blocked: true, reason: 'unparseable IP address' };
    const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
    // ::ffff:a.b.c.d (IPv4-mapped) and 64:ff9b::a.b.c.d (NAT64) carry an IPv4 address: judge that.
    if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return checkV4(b.slice(12), host, strict);
    if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) {
      return checkV4(b.slice(12), host, strict);
    }
    if (zero(0, 16)) return { blocked: true, reason: 'unspecified address (::)' };
    if (zero(0, 15) && b[15] === 1) return privateVerdict('loopback', host, strict);
    if (b[0] === 0xfe && ((b[1] ?? 0) & 0xc0) === 0x80) {
      return { blocked: true, reason: 'link-local address (fe80::/10)' };
    }
    if (b[0] === 0xff) return { blocked: true, reason: 'multicast address' };
    if (
      b[0] === 0xfd &&
      b[1] === 0x00 &&
      b[2] === 0x0e &&
      b[3] === 0xc2 &&
      zero(4, 14) &&
      b[14] === 0x02 &&
      b[15] === 0x54
    ) {
      return { blocked: true, reason: 'cloud-metadata address (fd00:ec2::254)' };
    }
    if (((b[0] ?? 0) & 0xfe) === 0xfc) return privateVerdict('private-network (ULA)', host, strict);
    return OK;
  };

  const assertUrlAllowed = (raw: string, opts: { strict?: boolean } = {}): URL => {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new BlockedDestinationError(`Not a valid URL: ${raw.slice(0, 80)}`);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new BlockedDestinationError(
        `Blocked: only http(s) URLs are allowed (got ${u.protocol})`,
      );
    }
    const host = stripBrackets(u.hostname);
    if (net.isIP(host)) {
      const v = checkIp(host, host, opts.strict);
      if (v.blocked) throw new BlockedDestinationError(`Blocked destination ${host}: ${v.reason}`);
    }
    return u;
  };

  const assertUrlResolvesSafely = async (raw: string, opts: { strict?: boolean } = {}) => {
    const u = assertUrlAllowed(raw, opts);
    const host = stripBrackets(u.hostname);
    if (net.isIP(host)) return;
    const addresses = await new Promise<string[]>((resolve, reject) =>
      dns.lookup(host, { all: true }, (err, list) =>
        err ? reject(err) : resolve(list.map((a) => a.address)),
      ),
    );
    for (const a of addresses) {
      const v = checkIp(a, host, opts.strict);
      if (v.blocked)
        throw new BlockedDestinationError(`Blocked destination ${host} → ${a}: ${v.reason}`);
    }
  };

  const makeGuardedLookup = (strict = false): net.LookupFunction =>
    ((hostname: string, options: LookupOptions, callback: LookupCallback) => {
      // dns.lookup is read at call time, so tests and resolver shims still apply.
      dns.lookup(hostname, options, ((err, address, family) => {
        if (err) return callback(err, address, family);
        const list = Array.isArray(address) ? address.map((a) => a.address) : [address];
        for (const a of list) {
          const v = checkIp(a, hostname, strict);
          if (v.blocked) {
            const blocked = new BlockedDestinationError(
              `Blocked destination ${hostname} → ${a}: ${v.reason}`,
            );
            return callback(blocked as NodeJS.ErrnoException, address, family);
          }
        }
        callback(null, address, family);
      }) as LookupCallback);
    }) as net.LookupFunction;

  const lookup = makeGuardedLookup();
  // IPv4 first: some NAT64 networks hand out IPv6 addresses that are not reachable.
  const base = { family: 4, lookup } as const;

  return {
    policy,
    maxResponseBytes: policy.maxResponseBytes,
    checkIp,
    assertUrlAllowed,
    assertUrlResolvesSafely,
    makeGuardedLookup,
    agents: {
      http: new http.Agent(base),
      https: new https.Agent(base),
      httpsInsecure: new https.Agent({ ...base, rejectUnauthorized: false }),
    },
    createGuardedAgents: ({ maxSockets }) => ({
      http: new http.Agent({ ...base, keepAlive: true, maxSockets }),
      https: new https.Agent({ ...base, keepAlive: true, maxSockets }),
      httpsInsecure: new https.Agent({
        ...base,
        keepAlive: true,
        maxSockets,
        rejectUnauthorized: false,
      }),
    }),
  };
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;
