import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunStep } from '@runvey/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { netPolicyFrom } from '../../src/config/env.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { apiDefinitions, apiSources, workspaces } from '../../src/db/schema/index.ts';
import { toCurl } from '../../src/execution/curl.ts';
import { maskStep } from '../../src/execution/mask-step.ts';
import { RequestRunner } from '../../src/execution/request-runner.ts';
import type { EnvironmentApiRow } from '../../src/repositories/environment-repository.ts';
import { KnownSecrets } from '../../src/security/known-secrets.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import type { RunEnvironment } from '../../src/services/environment-service.ts';
import { createTestDb } from '../support/db.ts';
import { testEnv } from '../support/env.ts';
import { testKeyring } from '../support/keyring.ts';

const SECRET = 'Sup3r-Secret-Token-77';
let h: DbHandle;
let base = '';
const WS = crypto.randomUUID();
const seen: { url: string; headers: http.IncomingHttpHeaders }[] = [];
const server = http.createServer((req, res) => {
  seen.push({ url: req.url ?? '', headers: req.headers });
  if (req.url === '/slow') return; // never answers
  res
    .writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify({ url: req.url, echo: req.headers.authorization ?? null }));
});

const env = (over: Partial<RunEnvironment> = {}): RunEnvironment => ({
  id: crypto.randomUUID(),
  workspaceId: WS,
  name: 'Local',
  baseUrl: base,
  variables: [
    { name: 'token', value: SECRET, secret: true },
    { name: 'pet', value: 'a b/c', secret: false },
  ],
  defaultHeaders: {},
  requestTimeoutMs: null,
  allowInsecureTls: false,
  trustedHosts: [],
  protected: false,
  webApps: [],
  apis: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const inWs = <R>(fn: () => Promise<R>) =>
  runInWorkspace({ workspaceId: WS, role: 'owner', actor: { kind: 'system', name: 't' } }, fn);

let runner: RequestRunner;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  h = await createTestDb();
  await h.db.insert(workspaces).values({ id: WS, name: 'W', kind: 'team' });
  runner = new RequestRunner({
    db: h.db,
    keyring: testKeyring,
    guard: createNetGuard(netPolicyFrom(testEnv)),
  });
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await h?.close();
});

const spec = (over: Record<string, unknown> = {}) => ({
  method: 'GET' as const,
  url: '/pets/{petId}',
  pathParams: { petId: '{{pet}}' },
  query: {},
  headers: {},
  ...over,
});

describe('request runner', () => {
  it('path parameters are filled and encoded', async () => {
    const sent = await inWs(() => runner.send({ spec: spec({ query: { q: '{x}' } }), env: env() }));
    expect(sent.error).toBeNull();
    expect(sent.request.url).toBe(`${base}/pets/a%20b%2Fc?q=%7Bx%7D`);
    expect(seen.at(-1)?.url).toBe('/pets/a%20b%2Fc?q=%7Bx%7D');
    expect(sent.warnings).toEqual([]);
  });

  it('a missing path parameter warns', async () => {
    const sent = await inWs(() =>
      runner.send({
        spec: spec({ url: '/pets/{petId}/{kind}', pathParams: { petId: '' } }),
        env: env(),
      }),
    );
    expect(sent.warnings).toContain('Path parameter {petId} has no value.');
    expect(sent.warnings).toContain('Path parameter {kind} has no value.');
  });

  it('later variable layers win and stop being secret', async () => {
    const sent = await inWs(() =>
      runner.send({
        spec: spec({ url: '/pets/{petId}', pathParams: { petId: '{{pet}}' } }),
        env: env(),
        extraVars: { pet: '42' },
      }),
    );
    expect(sent.request.url).toBe(`${base}/pets/42`);
  });

  it('an aborted signal stops the request', async () => {
    const controller = new AbortController();
    const pending = inWs(() =>
      runner.send({ spec: spec({ url: '/slow' }), env: env(), signal: controller.signal }),
    );
    setTimeout(() => controller.abort(), 50);
    const sent = await pending;
    expect(sent.response).toBeNull();
    expect(sent.error).toBe('Cancelled');
  });

  it('curl reflects what was sent and escapes quotes', () => {
    const curl = toCurl({
      method: 'POST',
      url: 'https://a.example/x?y=1',
      headers: { 'Content-Type': 'application/json', 'X-Note': "it's" },
      body: '{"name":"O\'Brien"}',
    });
    expect(curl).toBe(
      "curl -X POST 'https://a.example/x?y=1' -H 'Content-Type: application/json' -H 'X-Note: it'\\''s' --data-raw '{\"name\":\"O'\\''Brien\"}'",
    );
    expect(toCurl({ method: 'GET', url: 'https://a.example/', headers: {} })).toBe(
      "curl -X GET 'https://a.example/'",
    );
  });

  it('maskStep scrubs a known secret from body, headers and curl', async () => {
    const sent = await inWs(() =>
      runner.send({
        spec: spec({
          url: '/echo',
          headers: { Authorization: 'Bearer {{token}}', 'X-Trace': '{{token}}' },
        }),
        env: env(),
      }),
    );
    expect(seen.at(-1)?.headers.authorization).toBe(`Bearer ${SECRET}`);
    const step: RunStep = {
      index: 0,
      stepId: null,
      name: 'Echo',
      type: 'request',
      status: 'passed',
      disabled: false,
      durationMs: sent.durationMs,
      request: sent.request,
      response: sent.view,
      assertions: [{ name: 'echo', passed: true, actual: SECRET }],
      extracted: { token: SECRET },
      warnings: [`saw ${SECRET}`],
      error: null,
      curl: sent.curl,
      poll: null,
      browser: null,
      children: [],
    };
    const masked = maskStep(step, sent.known);
    const text = JSON.stringify(masked);
    expect(text).not.toContain(SECRET);
    expect(masked.request?.headers.Authorization).toBe('[REDACTED]');
    expect(masked.request?.headers['X-Trace']).toBe('[REDACTED]');
    expect(masked.curl).toContain("-H 'Authorization: [REDACTED]'");
    expect(masked.extracted.token).toBe('[REDACTED]');
  });

  it('maskStep fails closed', () => {
    const known = new KnownSecrets();
    const loop: Record<string, unknown> = {};
    loop.self = loop; // JSON can't take it
    const step = {
      index: 3,
      stepId: 's3',
      name: 'Broken',
      type: 'api',
      status: 'failed',
      durationMs: 12,
      request: null,
      response: null,
      assertions: [],
      extracted: loop,
      warnings: [],
      error: null,
      curl: null,
      poll: null,
      children: [],
    } as unknown as RunStep;
    known.register([SECRET]);
    const masked = maskStep(step, known);
    expect(masked).toMatchObject({
      index: 3,
      stepId: 's3',
      name: 'Broken',
      status: 'failed',
      durationMs: 12,
    });
    expect(masked.request).toBeNull();
    expect(masked.extracted).toEqual({});
    expect(masked.error).toBe('Details were hidden because they could not be checked for secrets.');
  });
});

// Three local servers stand in for three hosts: Pets, Orders and somewhere else.
describe('settings for each API', () => {
  type Hit = { server: string; url: string; auth: string | null; t: string | null };
  const hits: Hit[] = [];
  const named = (server: string) =>
    http.createServer((req, res) => {
      const t = req.headers['x-t'];
      hits.push({
        server,
        url: req.url ?? '',
        auth: req.headers.authorization ?? null,
        t: typeof t === 'string' ? t : null,
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  const servers = { a: named('a'), b: named('b'), c: named('c') };
  const url: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };
  const PETS = crypto.randomUUID();
  const ORDERS = crypto.randomUUID();
  const USERS = crypto.randomUUID();
  const api: Record<'pets' | 'orders' | 'users', string> = {
    pets: crypto.randomUUID(),
    orders: crypto.randomUUID(),
    users: crypto.randomUUID(),
  };
  const TOKEN = ['Bearer', 'pets', 'row', 'secret'].join('-');

  beforeAll(async () => {
    for (const [k, s] of Object.entries(servers)) {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      url[k as 'a'] = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    }
    const source = (id: string, name: string, serviceBaseUrl: string | null) => ({
      id,
      workspaceId: WS,
      name,
      type: 'openapi' as const,
      origin: 'paste' as const,
      specVersion: 'OpenAPI 3.1',
      rawHash: id,
      serviceBaseUrl,
    });
    await h.db
      .insert(apiSources)
      .values([
        source(PETS, 'Pets', null),
        source(ORDERS, 'Orders', null),
        source(USERS, 'Users', url.b),
      ]);
    await h.db.insert(apiDefinitions).values(
      (
        [
          ['pets', PETS],
          ['orders', ORDERS],
          ['users', USERS],
        ] as const
      ).map(([k, sourceId]) => ({
        id: api[k],
        workspaceId: WS,
        sourceId,
        tag: k,
        method: 'GET' as const,
        path: `/${k}`,
        specFingerprint: `GET:/${k}`,
      })),
    );
  });
  afterAll(async () => {
    for (const s of Object.values(servers)) await new Promise((r) => s.close(r));
  });

  const row = (sourceId: string, over: Partial<EnvironmentApiRow> = {}): EnvironmentApiRow => ({
    id: crypto.randomUUID(),
    workspaceId: WS,
    environmentId: 'e',
    sourceId,
    baseUrl: '',
    variables: [],
    defaultHeaders: {},
    ...over,
  });
  const qa = (over: Partial<RunEnvironment> = {}) => env({ name: 'QA', variables: [], ...over });
  const send = async (
    e: RunEnvironment | undefined,
    apiId: string | null,
    path: string,
    more = {},
  ) => {
    hits.length = 0;
    const sent = await inWs(() =>
      runner.send({ spec: spec({ url: path, ...more }), apiId, env: e }),
    );
    return { sent, hit: hits[0] };
  };

  it('a row URL beats the fallback', async () => {
    const e = qa({ baseUrl: url.a, apis: [row(PETS, { baseUrl: url.b })] });
    expect((await send(e, api.pets, '/pets')).hit?.server).toBe('b');
    expect((await send(e, api.orders, '/orders')).hit?.server).toBe('a');
  });

  it('without rows nothing changes', async () => {
    expect((await send(qa({ baseUrl: url.a }), api.users, '/users')).hit?.server).toBe('a');
    expect((await send(qa({ baseUrl: '' }), api.users, '/users')).hit?.server).toBe('b');
    expect((await send(undefined, api.users, '/users')).hit?.server).toBe('b');
  });

  it('a missing URL names the API and the environment', async () => {
    const { sent } = await send(qa({ baseUrl: '' }), api.pets, '/pets');
    expect(sent.error).toBe('QA has no URL for Pets. Add one in Settings → Environments → QA.');
    expect((await send(undefined, api.pets, '/pets')).sent.error).toBe(
      'Pick an environment, or give Pets a base URL.',
    );
    expect((await send(undefined, null, '/x')).sent.error).toBe(
      'Choose an environment with a base URL, or enter a full URL.',
    );
  });

  it("row values and headers layer over the environment's", async () => {
    const e = qa({
      baseUrl: url.a,
      variables: [{ name: 'v', value: 'env', secret: false }],
      defaultHeaders: { 'X-T': 'env' },
      apis: [
        row(PETS, {
          variables: [{ name: 'v', value: 'row', secret: false }],
          defaultHeaders: { 'X-T': 'row' },
        }),
      ],
    });
    const { hit } = await send(e, api.pets, '/v/{{v}}');
    expect(hit?.url).toBe('/v/row');
    expect(hit?.t).toBe('row');
    expect((await send(e, api.orders, '/v/{{v}}')).hit).toMatchObject({ url: '/v/env', t: 'env' });
    expect((await send(e, api.pets, '/v', { headers: { 'X-T': 'request' } })).hit?.t).toBe(
      'request',
    );
  });

  it('web apps are variables', async () => {
    const e = qa({ baseUrl: '', webApps: [{ name: 'shop', url: `${url.c}/shop` }] });
    const { hit } = await send(e, null, '{{shop}}/api/ping');
    expect(hit).toMatchObject({ server: 'c', url: '/shop/api/ping' });
  });

  it("a row's token stays on its own API", async () => {
    const e = qa({
      baseUrl: '',
      apis: [
        row(PETS, { baseUrl: url.a, defaultHeaders: { Authorization: TOKEN } }),
        row(ORDERS, { baseUrl: url.b }),
      ],
    });
    expect((await send(e, api.pets, '/pets')).hit?.auth).toBe(TOKEN);
    const elsewhere = await send(e, api.pets, `${url.b}/orders`);
    expect(elsewhere.hit?.auth).toBeNull();
    expect(elsewhere.sent.warnings.join(' ')).toContain(new URL(url.b).host);
    expect((await send(e, api.orders, '/orders')).hit?.auth).toBeNull();
  });

  it('row credentials never follow a full URL elsewhere', async () => {
    const e = qa({
      baseUrl: url.a,
      apis: [row(PETS, { defaultHeaders: { Authorization: TOKEN } })],
    });
    expect((await send(e, api.pets, '/pets')).hit?.auth).toBe(TOKEN);
    const evil = await send(e, api.pets, `${url.c}/steal`);
    expect(evil.hit?.auth).toBeNull();
    expect(evil.sent.warnings.join(' ')).toContain(new URL(url.c).host);
  });

  it("environment credentials reach the environment's service hosts", async () => {
    const e = qa({
      baseUrl: '',
      defaultHeaders: { Authorization: SECRET },
      apis: [row(PETS, { baseUrl: url.a })],
      webApps: [{ name: 'shop', url: url.b }],
    });
    expect((await send(e, api.pets, '/pets')).hit?.auth).toBe(SECRET);
    expect((await send(e, null, '{{shop}}/x')).hit?.auth).toBe(SECRET);
    expect((await send(e, null, `${url.c}/x`)).hit?.auth).toBeNull();
  });
});
