import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGuardedFetch } from '../../src/security/guarded-fetch.ts';
import { BlockedDestinationError, createNetGuard } from '../../src/security/net-guard.ts';

const OPEN = { blockPrivateNetworks: false, allowedPrivateHosts: [], maxResponseBytes: 1 << 20 };
const CLOSED = { ...OPEN, blockPrivateNetworks: true };

let server: http.Server | undefined;
let hits = 0;

async function serve(handler: http.RequestListener): Promise<string> {
  hits = 0;
  server = http.createServer((req, res) => {
    hits += 1;
    handler(req, res);
  });
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

describe('createGuardedFetch', () => {
  it('streams a chunked body as it arrives', async () => {
    let sentB = false;
    const base = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('a');
      setTimeout(() => {
        sentB = true;
        res.end('b');
      }, 100);
    });
    const res = await createGuardedFetch(createNetGuard(OPEN))(`${base}/s`);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('a');
    expect(sentB).toBe(false);
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    expect(rest).toBe('b');
  });

  it('a private host is refused when blocking is on', async () => {
    const base = await serve((_req, res) => res.end('x'));
    await expect(createGuardedFetch(createNetGuard(CLOSED))(`${base}/`)).rejects.toBeInstanceOf(
      BlockedDestinationError,
    );
    expect(hits).toBe(0);
  });

  it('an allowed private host passes', async () => {
    const base = await serve((_req, res) => res.end('x'));
    const guard = createNetGuard({ ...CLOSED, allowedPrivateHosts: ['localhost'] });
    const res = await createGuardedFetch(guard)(base.replace('127.0.0.1', 'localhost'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('x');
  });

  it('redirects are not followed', async () => {
    const base = await serve((_req, res) => {
      res.writeHead(302, { location: '/elsewhere' });
      res.end();
    });
    const res = await createGuardedFetch(createNetGuard(OPEN))(`${base}/`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/elsewhere');
    expect(hits).toBe(1);
  });

  it('abort stops the request', async () => {
    let closed = false;
    const base = await serve((req, res) => {
      res.writeHead(200);
      res.write('start');
      req.socket.on('close', () => {
        closed = true;
      });
    });
    const ctl = new AbortController();
    const res = await createGuardedFetch(createNetGuard(OPEN))(`${base}/`, { signal: ctl.signal });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    ctl.abort();
    await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(true);
  });

  it('POST sends the JSON body and headers', async () => {
    const base = await serve((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ body, auth: req.headers['x-api-key'], method: req.method }));
      });
    });
    const res = await createGuardedFetch(createNetGuard(OPEN))(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': 'k1', 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    });
    expect(await res.json()).toEqual({ body: '{"a":1}', auth: 'k1', method: 'POST' });
  });
});
