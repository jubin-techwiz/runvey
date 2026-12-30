import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ApiDraft, ApiDraftCall } from '@runvey/contracts';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { callToStep, draftToWorkflow } from '../../src/api-draft/to-steps.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

// A draft becomes ordinary API steps, and a preview run tries its calls in order against an
// environment without saving anything (port of Stitch t-api-draft-run): only GETs unless data
// changes are confirmed, values passed from call to call, a call whose provider did not run
// waits, a missing secret stops the run before anything is sent, and History stays untouched.

type Agent = ReturnType<typeof request.agent>;
const PW = 'Typed-Secret-9';
const ISSUED = 'tok-Mock-12345678';
const CUST = 'cus_9001';
const INV = 'inv_77001';

const hits: Array<{ method: string; url: string; auth?: string | undefined; body: string }> = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => {
    raw += c;
  });
  req.on('end', () => {
    hits.push({
      method: req.method ?? '',
      url: req.url ?? '',
      auth: req.headers.authorization,
      body: raw,
    });
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/api/login') {
      let b: { password?: string } = {};
      try {
        b = JSON.parse(raw);
      } catch {}
      return b.password === PW
        ? json(200, { token: ISSUED })
        : json(401, { error: 'bad password' });
    }
    if (req.url === '/api/customers')
      return req.headers.authorization === `Bearer ${ISSUED}`
        ? json(200, { customers: [{ id: CUST }] })
        : json(401, { error: 'no token' });
    if (req.url === '/api/invoices') return json(201, { id: INV });
    if (req.url === `/api/invoices/${INV}/send`) return json(200, { sent: true });
    if (req.url === '/api/open') return json(401, { error: 'login first' });
    if (req.url === '/api/ping') return json(200, { ok: true });
    json(404, { error: 'nope' });
  });
});
let origin = '';
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const status = (expected: number) => [{ type: 'status' as const, op: 'equals' as const, expected }];
const call = (over: Partial<ApiDraftCall> & { id: string }): ApiDraftCall => ({
  include: true,
  group: { key: 'a', label: 'A' },
  name: 'x',
  method: 'GET',
  host: origin,
  path: '/',
  queryParams: {},
  headers: {},
  extracts: [],
  assertions: status(200),
  secretRefs: [],
  dependsOn: [],
  ...over,
});
const calls = () => {
  const login = call({
    id: 'c1',
    name: 'Log in',
    method: 'POST',
    path: '/api/login',
    headers: { 'content-type': 'application/json' },
    body: { email: 'a@b.co', password: '{{password}}' },
    extracts: [{ variable: 'token', jsonPath: '$.token' }],
    secretRefs: ['password'],
  });
  const list = call({
    id: 'c2',
    name: 'List customers',
    path: '/api/customers',
    headers: { authorization: 'Bearer {{token}}' },
    extracts: [{ variable: 'customerId', jsonPath: '$.customers[0].id' }],
    dependsOn: ['c1'],
  });
  const create = call({
    id: 'c3',
    name: 'Create invoice',
    method: 'POST',
    path: '/api/invoices',
    headers: { 'content-type': 'application/json' },
    body: { customerId: '{{customerId}}', amount: 10 },
    assertions: status(201),
    extracts: [{ variable: 'invoiceId', jsonPath: '$.id' }],
    dependsOn: ['c2'],
  });
  const send = call({
    id: 'c4',
    name: 'Send invoice',
    method: 'POST',
    path: '/api/invoices/{{invoiceId}}/send',
    dependsOn: ['c3'],
  });
  const ping = call({ id: 'c5', name: 'Ping', path: '/api/ping' });
  return [login, list, create, send, ping];
};
const draftOf = (
  list: ApiDraftCall[],
  variables = [{ name: 'password', value: '', secret: true }],
): ApiDraft => ({
  source: 'capture',
  hosts: [{ origin, calls: list.length, selected: true }],
  calls: list,
  variables,
  warnings: [],
});

type Result = {
  callId: string;
  state: string;
  reason?: string;
  hint?: string;
  step?: { response?: { status: number } };
};
type Preview = { results: Result[]; missingSecrets: string[] };

describe('draft to workflow steps', () => {
  it('a call becomes an enabled API step with its request, extracts and assertions', () => {
    const [login] = calls() as [ApiDraftCall];
    const step = callToStep({ ...login, path: '{{baseUrl2}}/api/login', headers: {} });
    expect(step).toMatchObject({
      id: 'c1',
      type: 'api',
      name: 'Log in',
      enabled: true,
      continueOnFailure: false,
      apiId: null,
      request: { method: 'POST', url: '{{baseUrl2}}/api/login', query: {}, headers: {} },
      extracts: login.extracts,
      assertions: login.assertions,
    });
    expect(JSON.parse(step.type === 'api' ? (step.request.body ?? '') : '')).toEqual({
      email: 'a@b.co',
      password: '{{password}}',
    });
    // A text body stays text.
    const form = callToStep(call({ id: 'f', method: 'POST', body: 'a=1&b={{x}}' }));
    expect(form.type === 'api' && form.request.body).toBe('a=1&b={{x}}');
  });

  it('only included calls, in order; a secret is left to the environment, other variables keep theirs', () => {
    const [login, list, create, send] = calls() as ApiDraftCall[];
    const input = draftToWorkflow('From browser', {
      ...draftOf(
        [
          login as ApiDraftCall,
          { ...(list as ApiDraftCall), include: false },
          create as ApiDraftCall,
          send as ApiDraftCall,
        ],
        [
          { name: 'password', value: PW, secret: true },
          { name: 'baseUrl2', value: 'https://other.example', secret: false },
        ],
      ),
    });
    expect(input.name).toBe('From browser');
    expect(input.steps?.map((s) => s.name)).toEqual(['Log in', 'Create invoice', 'Send invoice']);
    expect(new Set(input.steps?.map((s) => s.id)).size).toBe(3);
    expect(input.variables).toEqual([{ name: 'baseUrl2', value: 'https://other.example' }]);
    expect(input.description).toMatch(/\{\{password\}\}/);
    expect(JSON.stringify(input)).not.toContain(PW);
  });
});

describe('API draft routes', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let environmentId: string;

  const setUp = async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
    environmentId = (
      await owner.post('/api/environments').send({ name: 'Mock', baseUrl: origin }).expect(201)
    ).body.id;
  };
  afterEach(async () => {
    await t?.db.close();
  });
  const preview = async (body: Record<string, unknown>, expected = 200) =>
    (await owner.post('/api/api-drafts/preview-run').send(body).expect(expected)).body as Preview;
  const stateOf = (r: Preview, id: string) => r.results.find((x) => x.callId === id)?.state;
  const counts = async () => ({
    runs: (await owner.get('/api/runs').expect(200)).body.total as number,
    tests: (await owner.get('/api/tests').expect(200)).body.total as number,
  });

  it('a preview run refuses a POST without confirmation', async () => {
    await setUp();
    const before = await counts();
    for (const confirmed of [undefined, false]) {
      hits.length = 0;
      const safe = await preview({
        draft: draftOf(calls()),
        environmentId,
        values: { password: PW },
        ...(confirmed === undefined ? {} : { confirmedMutating: confirmed }),
      });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.every((h) => h.method === 'GET')).toBe(true);
      expect(safe.results.map((r) => r.callId)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
      expect(stateOf(safe, 'c1')).toBe('not-run');
      expect(stateOf(safe, 'c3')).toBe('not-run');
      expect(stateOf(safe, 'c4')).toBe('not-run');
      expect(stateOf(safe, 'c5')).toBe('passed');
      // It needs the token the login gives, and the login did not run.
      expect(stateOf(safe, 'c2')).toBe('waiting');
      expect(safe.results[0]?.reason).toMatch(/changes data/i);
      expect(safe.results[1]?.reason).toMatch(/Log in/);
      expect(safe.results[4]?.step?.response?.status).toBe(200);
      expect(safe.missingSecrets).toEqual([]);
    }
    expect(await counts()).toEqual(before);
  });

  it('a confirmed preview runs every call in order and passes values along, masked', async () => {
    await setUp();
    const before = await counts();
    hits.length = 0;
    const all = await preview({
      draft: draftOf(calls()),
      environmentId,
      values: { password: PW },
      confirmedMutating: true,
    });
    expect(all.results.map((r) => r.state)).toEqual(Array(5).fill('passed'));
    expect(hits.map((h) => `${h.method} ${h.url}`)).toEqual([
      'POST /api/login',
      'GET /api/customers',
      'POST /api/invoices',
      `POST /api/invoices/${INV}/send`,
      'GET /api/ping',
    ]);
    expect(JSON.parse(hits[0]?.body ?? '{}').password).toBe(PW);
    expect(hits[1]?.auth).toBe(`Bearer ${ISSUED}`);
    expect(JSON.parse(hits[2]?.body ?? '{}').customerId).toBe(CUST);
    const returned = JSON.stringify(all);
    expect(returned).not.toContain(PW);
    expect(returned).not.toContain(ISSUED);
    // Nothing was saved: no run, no workflow.
    expect(await counts()).toEqual(before);
  });

  it('a failed login makes the calls that need it wait', async () => {
    await setUp();
    hits.length = 0;
    const bad = await preview({
      draft: draftOf(calls()),
      environmentId,
      values: { password: 'wrong-Pass-1' },
      confirmedMutating: true,
    });
    expect(stateOf(bad, 'c1')).toBe('failed');
    expect(stateOf(bad, 'c2')).toBe('waiting');
    expect(stateOf(bad, 'c3')).toBe('waiting');
    expect(hits.some((h) => h.url === '/api/customers')).toBe(false);
  });

  it('a missing secret stops the preview before anything is sent', async () => {
    await setUp();
    hits.length = 0;
    const missing = await preview({
      draft: draftOf(calls()),
      environmentId,
      values: {},
      confirmedMutating: true,
    });
    expect(missing.missingSecrets).toEqual(['password']);
    expect(missing.results.every((r) => r.state === 'not-run')).toBe(true);
    expect(hits).toHaveLength(0);
    // A secret an earlier call extracts is not missing.
    const upstream = await preview({
      draft: draftOf(
        [
          call({
            id: 'u1',
            name: 'Log in',
            method: 'POST',
            path: '/api/login',
            headers: { 'content-type': 'application/json' },
            body: { password: PW },
            extracts: [{ variable: 'apiToken', jsonPath: '$.token' }],
          }),
          call({
            id: 'u2',
            name: 'List',
            path: '/api/customers',
            headers: { authorization: 'Bearer {{apiToken}}' },
            secretRefs: ['apiToken'],
            dependsOn: ['u1'],
          }),
        ],
        [{ name: 'apiToken', value: '', secret: true }],
      ),
      environmentId,
      values: {},
      confirmedMutating: true,
    });
    expect(upstream.missingSecrets).toEqual([]);
    expect(upstream.results.map((r) => r.state)).toEqual(['passed', 'passed']);
  });

  it('a 401 without credentials says the call needs the login', async () => {
    await setUp();
    const open = await preview({
      draft: draftOf(
        [
          call({ id: 'o1', name: 'Open', path: '/api/open' }),
          call({
            id: 'o2',
            name: 'Open with header',
            path: '/api/open',
            headers: { authorization: 'Bearer abc-123456789' },
          }),
        ],
        [],
      ),
      environmentId,
      values: {},
    });
    expect(open.results[0]).toMatchObject({ state: 'failed', hint: 'needs-login' });
    expect(open.results[1]?.hint).toBeUndefined();
  });

  it("a masked value is ignored, and the environment's real one is used", async () => {
    await setUp();
    const withPassword = (
      await owner
        .post('/api/environments')
        .send({
          name: 'Mock with password',
          baseUrl: origin,
          variables: [{ name: 'password', value: PW, secret: true }],
        })
        .expect(201)
    ).body.id;
    const [login] = calls() as [ApiDraftCall];
    hits.length = 0;
    const masked = await preview({
      draft: draftOf([login]),
      environmentId: withPassword,
      values: { password: '***' },
      confirmedMutating: true,
    });
    expect(masked.missingSecrets).toEqual([]);
    expect(stateOf(masked, 'c1')).toBe('passed');
    expect(hits).toHaveLength(1);
    const none = await preview({
      draft: draftOf([login]),
      environmentId,
      values: { password: '***' },
      confirmedMutating: true,
    });
    expect(none.missingSecrets).toEqual(['password']);
  });

  it('a protected environment needs the production confirmation', async () => {
    await setUp();
    const prod = (
      await owner
        .post('/api/environments')
        .send({ name: 'Prod', baseUrl: origin, protected: true })
        .expect(201)
    ).body.id;
    const body = {
      draft: draftOf([call({ id: 'p', path: '/api/ping' })], []),
      environmentId: prod,
      values: {},
    };
    await preview(body, 409);
    const ok = await preview({ ...body, confirmProduction: true });
    expect(ok.results[0]?.state).toBe('passed');
  });

  it('a draft becomes an ordinary workflow that takes its secrets from the environment', async () => {
    await setUp();
    const created = (
      await owner
        .post('/api/api-drafts/create')
        .send({
          name: 'From browser',
          draft: draftOf(calls(), [{ name: 'password', value: PW, secret: true }]),
        })
        .expect(201)
    ).body;
    expect(created.steps.map((s: { name: string }) => s.name)).toEqual([
      'Log in',
      'List customers',
      'Create invoice',
      'Send invoice',
      'Ping',
    ]);
    // A secret isn't a workflow variable: an empty one would hide the environment's value.
    expect(created.variables).toEqual([]);
    expect(created.description).toMatch(/\{\{password\}\}/);
    expect(JSON.stringify(created)).not.toContain(PW);
    const read = (await owner.get(`/api/workflows/${created.id}`).expect(200)).body;
    expect(read.steps[0].request.url).toBe('/api/login');
    // Run against an environment that holds the secret, it signs in with the real value.
    const withPassword = (
      await owner
        .post('/api/environments')
        .send({
          name: 'Mock with password',
          baseUrl: origin,
          variables: [{ name: 'password', value: PW, secret: true }],
        })
        .expect(201)
    ).body.id;
    const runId = (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'workflow', id: created.id }, environmentId: withPassword })
        .expect(202)
    ).body.runId;
    let run = (await owner.get(`/api/runs/${runId}`).expect(200)).body;
    for (let i = 0; i < 400 && !['passed', 'failed', 'error'].includes(run.status); i++) {
      await new Promise((r) => setTimeout(r, 25));
      run = (await owner.get(`/api/runs/${runId}`).expect(200)).body;
    }
    expect(run.status).toBe('passed');
    // Nothing selected is refused.
    await owner
      .post('/api/api-drafts/create')
      .send({ name: 'Empty', draft: draftOf(calls().map((c) => ({ ...c, include: false }))) })
      .expect(400);
  });

  it('the draft routes share a limit of 30 a minute per person', async () => {
    await setUp();
    for (let i = 0; i < 30; i++) await owner.post('/api/api-drafts/create').send({}).expect(400);
    await owner.post('/api/api-drafts/preview-run').send({}).expect(429);
  });
});
