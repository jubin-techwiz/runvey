import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverSpecGroups, guardedGetText } from '../../src/imports/spec-discovery.ts';
import { guardedRequest } from '../../src/security/guarded-http.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 1024 * 1024,
});
let base = '';
const seen: Array<{ url: string | undefined; auth: string | undefined }> = [];

const routes: Record<string, (req: http.IncomingMessage, res: http.ServerResponse) => void> = {
  '/spec.json': (_q, r) =>
    r.writeHead(200, { 'content-type': 'application/json' }).end('{"openapi":"3.0.0"}'),
  '/to-metadata': (_q, r) =>
    r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end(),
  '/to-spec': (_q, r) => r.writeHead(301, { location: '/spec.json' }).end(),
  '/loop': (_q, r) => r.writeHead(302, { location: '/loop' }).end(),
  '/big': (_q, r) => {
    r.writeHead(200);
    r.end('x'.repeat(2048));
  },
  '/gzip-bomb': (_q, r) =>
    r.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(5 * 1024 * 1024))),
  '/gone': (_q, r) => r.writeHead(404).end('nope'),
  '/v3/api-docs/swagger-config': (_q, r) =>
    r.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        configUrl: '/v3/api-docs/swagger-config',
        urls: [
          { name: 'public', url: '/v3/api-docs/public' },
          { name: 'internal', url: '/v3/api-docs/internal' },
        ],
        'urls.primaryName': 'public',
      }),
    ),
  '/swagger-ui/index.html': (_q, r) =>
    r
      .writeHead(200, { 'content-type': 'text/html' })
      .end('<html><script src="./swagger-initializer.js"></script></html>'),
  '/swagger-ui/swagger-initializer.js': (_q, r) =>
    r
      .writeHead(200)
      .end(
        'window.ui = SwaggerUIBundle({ urls: [{url: "/specs/a.json", name: "A"}, {url: "http://169.254.169.254/x", name: "bad"}] })',
      ),
};

const server = http.createServer((req, res) => {
  seen.push({ url: req.url, auth: req.headers.authorization });
  const route = routes[req.url ?? ''];
  if (route) route(req, res);
  else res.writeHead(404).end();
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('guarded fetching', () => {
  it('fetches text and follows a redirect', async () => {
    const got = await guardedGetText(guard, `${base}/to-spec`);
    expect(got.raw).toBe('{"openapi":"3.0.0"}');
    expect(got.finalUrl).toBe(`${base}/spec.json`);
  });

  it('import refuses metadata redirect', async () => {
    await expect(guardedGetText(guard, `${base}/to-metadata`)).rejects.toMatchObject({
      status: 400,
      code: 'BLOCKED_DESTINATION',
    });
  });

  it('refuses too many redirects', async () => {
    await expect(guardedGetText(guard, `${base}/loop`)).rejects.toThrow(/Too many redirects/);
  });

  it('caps the size, counted after decompression', async () => {
    await expect(guardedGetText(guard, `${base}/big`, 1024)).rejects.toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
    await expect(guardedGetText(guard, `${base}/gzip-bomb`, 1024 * 1024)).rejects.toMatchObject({
      status: 413,
    });
    const cut = await guardedRequest(guard, `${base}/big`, { maxBytes: 100, overflow: 'truncate' });
    expect(cut).toMatchObject({ status: 200, truncated: true });
    expect(cut.body.length).toBe(100);
  });

  it('says what the address answered', async () => {
    await expect(guardedGetText(guard, `${base}/gone`)).rejects.toMatchObject({
      status: 400,
      code: 'FETCH_FAILED',
      message: expect.stringMatching(/answered 404/),
    });
  });

  it('drops credentials when a redirect leaves the origin', async () => {
    seen.length = 0;
    const other = base.replace('127.0.0.1', 'localhost');
    routes['/cross'] = (_q, r) => r.writeHead(302, { location: `${other}/spec.json` }).end();
    await guardedRequest(guard, `${base}/cross`, {
      maxBytes: 1024,
      overflow: 'error',
      headers: { Authorization: 'Bearer secret-token-value' },
    });
    expect(seen.map((s) => s.auth)).toEqual(['Bearer secret-token-value', undefined]);
  });
});

describe('spec discovery', () => {
  it('finds the groups of a swagger-config', async () => {
    const url = `${base}/v3/api-docs/swagger-config`;
    const found = await discoverSpecGroups(guard, url, await guardedGetText(guard, url));
    expect(found).toEqual({
      groups: [
        { name: 'public', url: `${base}/v3/api-docs/public` },
        { name: 'internal', url: `${base}/v3/api-docs/internal` },
      ],
      primaryName: 'public',
      configUrl: url,
    });
  });

  it('finds the specs behind a Swagger UI page, skipping refused addresses', async () => {
    const url = `${base}/swagger-ui/index.html`;
    const found = await discoverSpecGroups(guard, url, await guardedGetText(guard, url));
    expect(found?.groups).toEqual([{ name: 'A', url: `${base}/specs/a.json` }]);
  });

  it('finds nothing in an ordinary document', async () => {
    const url = `${base}/spec.json`;
    expect(await discoverSpecGroups(guard, url, await guardedGetText(guard, url))).toBeNull();
  });
});
