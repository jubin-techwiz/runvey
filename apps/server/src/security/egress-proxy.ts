import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import type { NetGuard } from './net-guard.ts';

// A small forward proxy that the browser is launched through, so every connection it makes
// (navigations, each redirect hop, sub-resources, WebSockets) is resolved and checked here by the
// same policy as API requests.
//
// Browser request interception only sees the URLs it is asked about, not the redirects Chromium
// follows itself, and never sees what a name resolves to. Here the proxy resolves the name, refuses
// forbidden addresses, and connects to the exact address it checked, so there is no window for DNS
// rebinding. strict also refuses loopback and private networks (for rendering untrusted HTML).

export type EgressProxy = {
  port: number;
  url: string;
  close(): Promise<void>;
};

export type EgressProxyOptions = {
  guard: NetGuard;
  strict: boolean;
  label: string;
  onRefused?: (target: string, reason: string) => void;
};

class Refused extends Error {}

const lookupAll = (host: string): Promise<string[]> =>
  new Promise((resolve, reject) =>
    dns.lookup(host, { all: true }, (err, list) =>
      err ? reject(err) : resolve(list.map((a) => a.address)),
    ),
  );

function splitHostPort(target: string, defaultPort: number): { host: string; port: number } {
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(target) ?? /^([^:]+)(?::(\d+))?$/.exec(target);
  if (!m?.[1]) throw new Refused(`bad target "${target.slice(0, 80)}"`);
  return { host: m[1], port: m[2] ? Number(m[2]) : defaultPort };
}

const SELF = /^(127\.|0\.0\.0\.0$|::1?$|::ffff:(?:127\.|7f|0\.0\.0\.0))/i;
const BLOCKED_HEADER = { 'X-Runvey-Egress': 'blocked' };

export function startEgressProxy(opts: EgressProxyOptions): Promise<EgressProxy> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    let ownPort = 0;

    // Resolves host, refuses if any address is forbidden, and returns the address to use (IPv4 first).
    const checkedAddress = async (host: string, port: number): Promise<string> => {
      const bare = host.replace(/^\[|\]$/g, '');
      const addresses = net.isIP(bare) ? [bare] : await lookupAll(bare);
      if (addresses.length === 0) throw new Refused(`${host} did not resolve`);
      for (const a of addresses) {
        const v = opts.guard.checkIp(a, bare, opts.strict);
        if (v.blocked) throw new Refused(`${host} → ${a}: ${v.reason}`);
      }
      const chosen = addresses.find((a) => net.isIPv4(a)) ?? (addresses[0] as string);
      if (port === ownPort && SELF.test(chosen)) {
        throw new Refused('the proxy cannot be used to reach itself');
      }
      return chosen;
    };

    const refuse = (target: string, err: unknown) =>
      opts.onRefused?.(target.slice(0, 120), err instanceof Error ? err.message : String(err));

    // HTTPS and WebSocket traffic: CONNECT host:port, then an opaque tunnel.
    server.on(
      'connect',
      async (req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer) => {
        clientSocket.on('error', () => {});
        try {
          const { host, port } = splitHostPort(req.url ?? '', 443);
          const address = await checkedAddress(host, port);
          const upstream = net.connect({ host: address, port }, () => {
            clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head);
            upstream.pipe(clientSocket);
            clientSocket.pipe(upstream);
          });
          // Long enough for WebSockets; either side closing ends the other.
          upstream.setTimeout(15 * 60_000, () => upstream.destroy());
          upstream.on('error', () => clientSocket.destroy());
          upstream.on('close', () => clientSocket.destroy());
          clientSocket.on('close', () => upstream.destroy());
        } catch (err) {
          refuse(req.url ?? '', err);
          clientSocket.end(
            'HTTP/1.1 403 Forbidden\r\nX-Runvey-Egress: blocked\r\nConnection: close\r\n\r\n',
          );
        }
      },
    );

    // Plain http://: the request line carries the absolute URL.
    server.on('request', async (req, res) => {
      try {
        const u = new URL(req.url ?? '');
        if (u.protocol !== 'http:') throw new Refused('only http:// is proxied here');
        const port = Number(u.port) || 80;
        const address = await checkedAddress(u.hostname, port);
        const headers = { ...req.headers };
        delete headers['proxy-connection'];
        delete headers['proxy-authorization'];
        const upstream = http.request(
          {
            host: address,
            port,
            method: req.method,
            path: u.pathname + u.search,
            headers,
            setHost: false,
            agent: false,
            timeout: 120_000,
          },
          (upstreamRes) => {
            res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
            upstreamRes.pipe(res);
          },
        );
        upstream.on('timeout', () => upstream.destroy());
        upstream.on('error', () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        req.pipe(upstream);
      } catch (err) {
        refuse(req.url ?? '', err);
        if (!res.headersSent) res.writeHead(err instanceof Refused ? 403 : 400, BLOCKED_HEADER);
        res.end('Blocked by Runvey egress policy');
      }
    });

    server.on('clientError', (_e, socket) => socket.destroy());
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      ownPort = (server.address() as net.AddressInfo).port;
      resolve({
        port: ownPort,
        url: `http://127.0.0.1:${ownPort}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
    server.unref();
  });
}

// One proxy per guard and policy, started on first use and kept for the life of the process.
const shared = new WeakMap<NetGuard, Map<boolean, Promise<EgressProxy>>>();

export function getEgressProxy(
  guard: NetGuard,
  strict: boolean,
  onRefused?: EgressProxyOptions['onRefused'],
): Promise<EgressProxy> {
  let byPolicy = shared.get(guard);
  if (!byPolicy) {
    byPolicy = new Map();
    shared.set(guard, byPolicy);
  }
  let proxy = byPolicy.get(strict);
  if (!proxy) {
    const options: EgressProxyOptions = { guard, strict, label: strict ? 'strict' : 'standard' };
    if (onRefused) options.onRefused = onRefused;
    proxy = startEgressProxy(options);
    proxy.catch(() => byPolicy.delete(strict));
    byPolicy.set(strict, proxy);
  }
  return proxy;
}
