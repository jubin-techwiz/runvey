import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunStep } from '@runvey/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { netPolicyFrom } from '../../src/config/env.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { workspaces } from '../../src/db/schema/index.ts';
import { toCurl } from '../../src/execution/curl.ts';
import { maskStep } from '../../src/execution/mask-step.ts';
import { RequestRunner } from '../../src/execution/request-runner.ts';
import type { EnvironmentRow } from '../../src/repositories/environment-repository.ts';
import { KnownSecrets } from '../../src/security/known-secrets.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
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

const env = (over: Partial<EnvironmentRow> = {}): EnvironmentRow => ({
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
