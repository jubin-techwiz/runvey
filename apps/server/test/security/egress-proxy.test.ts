import dns from 'node:dns';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type EgressProxy, startEgressProxy } from '../../src/security/egress-proxy.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 1024,
});

// Sends a raw CONNECT through the proxy and returns the status line.
const connect = (proxy: EgressProxy, target: string) =>
  new Promise<string>((resolve, reject) => {
    const socket = net.connect(proxy.port, '127.0.0.1', () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    });
    socket.once('data', (d) => {
      resolve(d.toString().split('\r\n')[0] ?? '');
      socket.destroy();
    });
    socket.on('error', reject);
  });

describe('egress proxy', () => {
  let proxy: EgressProxy;
  let upstream: http.Server;
  let upstreamPort: number;
  const refused: string[] = [];
  beforeAll(async () => {
    upstream = http.createServer((_req, res) => res.end('upstream ok'));
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    upstreamPort = (upstream.address() as AddressInfo).port;
    proxy = await startEgressProxy({
      guard,
      strict: false,
      label: 'test',
      onRefused: (t) => refused.push(t),
    });
  });
  afterAll(async () => {
    await proxy.close();
    await new Promise<void>((r) => upstream.close(() => r()));
  });
  afterEach(() => vi.restoreAllMocks());

  it('refuses CONNECT to a blocked address', async () => {
    expect(await connect(proxy, '169.254.169.254:443')).toBe('HTTP/1.1 403 Forbidden');
    expect(refused.at(-1)).toContain('169.254.169.254');
  });

  it('refuses CONNECT to a hostname that resolves to a blocked address', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _h: string,
      _o: unknown,
      cb: (...a: unknown[]) => void,
    ) => cb(null, [{ address: '169.254.169.254', family: 4 }])) as unknown as typeof dns.lookup);
    expect(await connect(proxy, 'rebind.example:443')).toBe('HTTP/1.1 403 Forbidden');
  });

  it('passes CONNECT to an allowed address', async () => {
    expect(await connect(proxy, `127.0.0.1:${upstreamPort}`)).toBe(
      'HTTP/1.1 200 Connection Established',
    );
  });

  it('refuses to proxy to itself', async () => {
    expect(await connect(proxy, `127.0.0.1:${proxy.port}`)).toBe('HTTP/1.1 403 Forbidden');
  });

  it('proxies plain http to an allowed address and blocks a metadata one', async () => {
    const viaProxy = (url: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        http
          .get(
            {
              host: '127.0.0.1',
              port: proxy.port,
              path: url,
              headers: { Host: new URL(url).host },
            },
            (res) => {
              let body = '';
              res.on('data', (c) => {
                body += c;
              });
              res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
            },
          )
          .on('error', reject);
      });
    expect(await viaProxy(`http://127.0.0.1:${upstreamPort}/`)).toEqual({
      status: 200,
      body: 'upstream ok',
    });
    const blocked = await viaProxy('http://169.254.169.254/latest/meta-data');
    expect(blocked.status).toBe(403);
    expect(blocked.body).toBe('Blocked by Runvey egress policy');
  });

  it('strict proxies refuse loopback', async () => {
    const strict = await startEgressProxy({ guard, strict: true, label: 'strict' });
    try {
      expect(await connect(strict, `127.0.0.1:${upstreamPort}`)).toBe('HTTP/1.1 403 Forbidden');
    } finally {
      await strict.close();
    }
  });
});
