import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
type Seen = {
  host: string;
  url: string;
  method: string;
  headers: http.IncomingHttpHeaders;
  body: string;
};

const BEARER = 'fixture-bearer-0001';
const HEADER_VALUE = 'hdr-fixture-0002';

function fixture(routes: (seen: Seen[]) => http.RequestListener) {
  const seen: Seen[] = [];
  const listener = routes(seen);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      seen.push({
        host: req.headers.host ?? '',
        url: req.url ?? '',
        method: req.method ?? '',
        headers: req.headers,
        body,
      });
      listener(req, res);
    });
  });
  return { server, seen, base: '' };
}

const b = fixture(() => (_req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' }).end('landed');
});
const a = fixture(() => (req, res) => {
  switch (req.url) {
    case '/redirect':
      return res.writeHead(302, { location: `${b.base}/landing` }).end();
    case '/big':
      return res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(5000));
    case '/slow':
      return; // never answers
    default:
      return res
        .writeHead(200, { 'content-type': 'application/json', 'x-served-by': 'a' })
        .end(JSON.stringify({ url: req.url, authorization: req.headers.authorization ?? null }));
  }
});

const listen = async (f: ReturnType<typeof fixture>, host: string) => {
  await new Promise<void>((r) => f.server.listen(0, '127.0.0.1', r));
  f.base = `http://${host}:${(f.server.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  await listen(a, '127.0.0.1');
  await listen(b, 'localhost');
});
afterAll(async () => {
  for (const f of [a, b]) {
    f.server.closeAllConnections();
    await new Promise<void>((r) => f.server.close(() => r()));
  }
});

describe('try an endpoint', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    a.seen.length = 0;
    b.seen.length = 0;
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  const environment = async (over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/environments')
        .send({
          name: 'Staging',
          baseUrl: a.base,
          variables: [
            { name: 'petId', value: '42', secret: false },
            { name: 'token', value: BEARER, secret: true },
          ],
          defaultHeaders: {
            Authorization: 'Bearer {{token}}',
            'X-Api-Key': HEADER_VALUE,
            Accept: 'application/json',
          },
          ...over,
        })
        .expect(201)
    ).body.id as string;
  const send = (body: Record<string, unknown>) =>
    owner.post('/api/try').send({ method: 'GET', ...body });

  it('sends with environment variables and headers', async () => {
    const environmentId = await environment();
    const res = await send({
      url: '/pets/{{petId}}',
      query: { verbose: 'yes' },
      headers: { 'X-Trace': 'on' },
      environmentId,
    }).expect(200);
    expect(res.body).toMatchObject({
      status: 200,
      statusText: 'OK',
      bodyEncoding: 'text',
      truncated: false,
      environmentId,
      warnings: [],
    });
    expect(res.body.headers['x-served-by']).toBe('a');
    expect(res.body.durationMs).toBeGreaterThanOrEqual(0);
    const [got] = a.seen;
    expect(got?.url).toBe('/pets/42?verbose=yes');
    expect(got?.headers).toMatchObject({
      authorization: `Bearer ${BEARER}`,
      'x-api-key': HEADER_VALUE,
      accept: 'application/json',
      'x-trace': 'on',
    });
  });

  it('path params in try', async () => {
    const environmentId = await environment();
    await send({ url: '/pets/{petId}', pathParams: { petId: 'a b' }, environmentId }).expect(200);
    expect(a.seen[0]?.url).toBe('/pets/a%20b');
  });

  it('uses the selected environment when none is named, and none when null', async () => {
    const environmentId = await environment();
    await owner.put('/api/preferences/environment').send({ environmentId }).expect(200);
    const chosen = await send({ url: '/selected' }).expect(200);
    expect(chosen.body.environmentId).toBe(environmentId);
    const none = await send({ url: '/selected', environmentId: null }).expect(400);
    expect(none.body.error.message).toBe(
      'Choose an environment with a base URL, or enter a full URL.',
    );
  });

  it('credentials not sent across a redirect', async () => {
    const environmentId = await environment();
    const res = await send({ url: '/redirect', environmentId }).expect(200);
    expect(res.body.body).toBe('landed');
    expect(a.seen[0]?.headers).toMatchObject({
      authorization: `Bearer ${BEARER}`,
      'x-api-key': HEADER_VALUE,
    });
    expect(b.seen[0]?.headers.authorization).toBeUndefined();
    expect(b.seen[0]?.headers['x-api-key']).toBeUndefined();
    expect(b.seen[0]?.headers.accept).toBe('application/json');
  });

  it("withholds an environment's credentials from a host it doesn't trust", async () => {
    const environmentId = await environment();
    const res = await send({
      url: `${b.base}/elsewhere`,
      environmentId,
      headers: { 'X-Token': '{{token}}' },
    }).expect(200);
    expect(b.seen[0]?.headers.authorization).toBeUndefined();
    expect(b.seen[0]?.headers['x-api-key']).toBeUndefined();
    expect(b.seen[0]?.headers['x-token']).toBe('');
    expect(res.body.warnings.join(' ')).toMatch(/not one of this environment's configured hosts/);
  });

  it("an imported API's credentials go only to the API's own host", async () => {
    const collection = {
      info: {
        name: 'Things',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: BEARER, type: 'string' }] },
      item: [{ name: 'Get thing', request: { method: 'GET', url: `${a.base}/thing` } }],
    };
    const { sourceId } = (
      await owner
        .post('/api/imports')
        .send({ content: JSON.stringify(collection) })
        .expect(201)
    ).body;
    const apiId = (await owner.get('/api/apis').query({ sourceId }).expect(200)).body.apis[0].id;
    // An environment with no credentials of its own, pointing somewhere else.
    const elsewhere = await environment({ baseUrl: b.base, variables: [], defaultHeaders: {} });
    const res = await send({ apiId, url: '/thing', environmentId: elsewhere }).expect(200);
    expect(b.seen[0]?.headers.authorization).toBeUndefined();
    expect(res.body.warnings.join(' ')).toMatch(/not sent there/);
    // Without an environment it goes to the API's own host, credentials included.
    await send({ apiId, url: '/thing', environmentId: null }).expect(200);
    expect(a.seen[0]?.headers.authorization).toBe(`Bearer ${BEARER}`);
  });

  it('blocked destination is 400', async () => {
    const res = await send({ url: 'http://169.254.169.254/latest/meta-data/' }).expect(400);
    expect(res.body.error.code).toBe('BLOCKED_DESTINATION');
  });

  it('large response is truncated', async () => {
    await t.db.close();
    t = await makeAuthApp({ RUNVEY_MAX_RESPONSE_MB: '0.001' });
    owner = (await setUpOwner(t)).agent;
    const res = await send({ url: `${a.base}/big` }).expect(200);
    expect(res.body.truncated).toBe(true);
    expect(res.body.body.length).toBe(Math.round(0.001 * 1024 * 1024));
    expect(res.body.warnings.join(' ')).toMatch(/cut at 1 KB/);
  });

  it('timeout gives a clear error', async () => {
    const environmentId = await environment({ requestTimeoutMs: 200 });
    const res = await send({ url: '/slow', environmentId }).expect(400);
    expect(res.body.error).toEqual({
      code: 'FETCH_FAILED',
      message: `${new URL(a.base).host} didn't answer within 200 ms.`,
    });
  });

  it('production needs confirmation', async () => {
    const environmentId = await environment({ protected: true });
    const refused = await send({ url: '/pets', environmentId }).expect(409);
    expect(refused.body.error.message).toBe(
      'This is a production environment. Confirm to send the request.',
    );
    expect(a.seen).toEqual([]);
    await send({ url: '/pets', environmentId, confirmProduction: true }).expect(200);
  });

  it('secret values are masked in the echo', async () => {
    const environmentId = await environment();
    const res = await send({ url: '/echo', environmentId }).expect(200);
    const all = JSON.stringify(res.body);
    expect(all).not.toContain(BEARER);
    expect(all).not.toContain(HEADER_VALUE);
    expect(JSON.parse(res.body.body).authorization).toBe('Bearer [REDACTED]');
    expect(res.body.request).toMatchObject({ method: 'GET', url: `${a.base}/echo` });
    expect(res.body.request.headers.Authorization).toBe('Bearer [REDACTED]');
  });

  it('viewers cannot send requests', async () => {
    await workspacesOf(owner);
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    const viewer = await invitePerson(t, owner, 'vera', {
      workspaceId: team.body.id,
      role: 'viewer',
    });
    await viewer.agent
      .post('/api/try')
      .set('x-runvey-workspace', team.body.id)
      .send({ method: 'GET', url: `${a.base}/x` })
      .expect(403);
  });
});
