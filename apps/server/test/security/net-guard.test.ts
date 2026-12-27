import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BlockedDestinationError,
  createNetGuard,
  type NetPolicy,
} from '../../src/security/net-guard.ts';

const OPEN: NetPolicy = {
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 1024,
};
const CLOSED: NetPolicy = {
  ...OPEN,
  blockPrivateNetworks: true,
  allowedPrivateHosts: ['build.internal', '*.corp.example'],
};

describe('checkIp', () => {
  const guard = createNetGuard(OPEN);

  it.each([
    '169.254.169.254',
    '169.254.1.1',
    '100.100.100.200',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    'fe80::1',
    'fd00:ec2::254',
    'ff02::1',
    '::ffff:169.254.169.254',
    '64:ff9b::169.254.169.254',
    '[fe80::1]',
    'not-an-ip',
  ])('always blocks %s', (ip) => {
    expect(guard.checkIp(ip).blocked).toBe(true);
  });

  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.64.0.1',
    '::1',
    'fc00::1',
    '::ffff:10.0.0.1',
  ])('allows private %s by default', (ip) => {
    expect(guard.checkIp(ip).blocked).toBe(false);
  });

  it.each(['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111'])('allows public %s', (ip) => {
    expect(guard.checkIp(ip).blocked).toBe(false);
    expect(createNetGuard(CLOSED).checkIp(ip).blocked).toBe(false);
  });

  it('blocks private networks when the policy says so', () => {
    const closed = createNetGuard(CLOSED);
    expect(closed.checkIp('10.0.0.5').blocked).toBe(true);
    expect(closed.checkIp('127.0.0.1', 'localhost').blocked).toBe(true);
  });

  it('allowlisted private hosts pass, exactly or by *. suffix', () => {
    const closed = createNetGuard(CLOSED);
    expect(closed.checkIp('10.0.0.5', 'build.internal').blocked).toBe(false);
    expect(closed.checkIp('10.0.0.5', 'ci.corp.example').blocked).toBe(false);
    expect(closed.checkIp('10.0.0.5', 'corp.example.evil').blocked).toBe(true);
    // The allowlist never opens metadata addresses.
    expect(closed.checkIp('169.254.169.254', 'build.internal').blocked).toBe(true);
  });

  it('strict blocks private networks whatever the policy', () => {
    expect(guard.checkIp('10.0.0.5', 'build.internal', true).blocked).toBe(true);
  });
});

describe('assertUrlAllowed', () => {
  const guard = createNetGuard(OPEN);

  it.each(['file:///etc/passwd', 'gopher://x', 'ftp://x/y', 'javascript:alert(1)'])(
    'refuses scheme %s',
    (url) => {
      expect(() => guard.assertUrlAllowed(url)).toThrow(BlockedDestinationError);
    },
  );

  it('refuses a literal metadata address and bad URLs', () => {
    expect(() => guard.assertUrlAllowed('http://169.254.169.254/latest/meta-data')).toThrow(
      /Blocked destination/,
    );
    expect(() => guard.assertUrlAllowed('http://[fe80::1]/')).toThrow(BlockedDestinationError);
    expect(() => guard.assertUrlAllowed('not a url')).toThrow(/Not a valid URL/);
  });

  it('returns the parsed URL when allowed', () => {
    expect(guard.assertUrlAllowed('https://api.example.com/x').hostname).toBe('api.example.com');
  });

  it('blocked destinations are 400 errors with a code', () => {
    try {
      guard.assertUrlAllowed('http://0.0.0.0/');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BlockedDestinationError);
      expect((err as BlockedDestinationError).status).toBe(400);
      expect((err as BlockedDestinationError).code).toBe('BLOCKED_DESTINATION');
    }
  });
});

describe('resolution at connect time', () => {
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  afterEach(() => vi.restoreAllMocks());

  // Makes every hostname resolve to one address, the way a hostile DNS record would.
  const resolveTo = (address: string) =>
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _h: string,
      opts: unknown,
      cb: (...a: unknown[]) => void,
    ) => {
      const all = typeof opts === 'object' && opts !== null && 'all' in opts && opts.all;
      if (all) cb(null, [{ address, family: address.includes(':') ? 6 : 4 }]);
      else cb(null, address, address.includes(':') ? 6 : 4);
    }) as unknown as typeof dns.lookup);

  const get = (agent: http.Agent, host: string) =>
    new Promise<string>((resolve, reject) => {
      http
        .get({ host, port, path: '/', agent }, (res) => {
          res.resume();
          res.on('end', () => resolve(String(res.statusCode)));
        })
        .on('error', reject);
    });

  it('the guarded agent refuses a hostname that resolves to a metadata address', async () => {
    resolveTo('169.254.169.254');
    const guard = createNetGuard(OPEN);
    await expect(get(guard.agents.http, 'rebind.example')).rejects.toThrow(BlockedDestinationError);
  });

  it('the guarded agent connects when the resolved address is allowed', async () => {
    resolveTo('127.0.0.1');
    await expect(get(createNetGuard(OPEN).agents.http, 'local.example')).resolves.toBe('200');
  });

  it('the guarded agent refuses private addresses when the policy blocks them', async () => {
    resolveTo('127.0.0.1');
    await expect(get(createNetGuard(CLOSED).agents.http, 'local.example')).rejects.toThrow(
      /private/,
    );
  });

  it('assertUrlResolvesSafely checks every resolved address', async () => {
    resolveTo('169.254.169.254');
    await expect(
      createNetGuard(OPEN).assertUrlResolvesSafely('https://looks-fine.example/'),
    ).rejects.toThrow(BlockedDestinationError);
  });

  it('exposes the response size cap', () => {
    expect(createNetGuard(OPEN).maxResponseBytes).toBe(1024);
  });
});
