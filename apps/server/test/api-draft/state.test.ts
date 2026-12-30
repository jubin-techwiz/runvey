import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ApiDraft } from '@runvey/contracts';
import type { BrowserContext } from 'playwright-core';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import {
  NETWORK_LIMIT,
  NetworkRecorder,
  RAW_BODY_BYTES,
  RECORDING_NETWORK_LIMIT,
} from '../../src/browser/network-recorder.ts';
import type { RunSessions } from '../../src/browser/run-sessions.ts';
import { newBrowserContext } from '../../src/browser/run-sessions.ts';
import type { RecorderService } from '../../src/recorder/recorder-service.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

// Where a draft's calls come from (port of Stitch t-network-capture, plus the three sources): what
// the browser keeps about each request (its resource type, when it started, cookie names only), how
// much a capture keeps, and drafts from a recording, a capture run and a stored run.

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = 'Shop-Password-Sentinel-7';
const COOKIE_VALUE = 'COOKIE-VALUE-SENTINEL';
const ISSUED = 'tok_shop_abcdef123456';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const html = (body: string, script = '') =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Shop</title></head><body>${body}<script>${script}</script></body></html>`;
const PAGES: Record<string, string> = {
  '/': html(
    '<img src="/pic.png"><script src="/app.js"></script>',
    `fetch('/api/a').then(() => fetch('/api/b')).then(() => { fetch('/api/slow'); fetch('/api/fast'); });`,
  ),
  '/many': html(
    '',
    `(async () => { for (let i = 0; i < 350; i++) await fetch('/api/n?i=' + i); })();`,
  ),
  '/mixed': html(
    '',
    `(async () => {
       const add = (n) => { for (let i = 0; i < n; i++) { const im = new Image(); im.src = '/pic.png?i=' + Math.random(); document.body.appendChild(im); } };
       add(12); await new Promise((r) => setTimeout(r, 400));
       await fetch('/api/first'); await new Promise((r) => setTimeout(r, 200)); add(12);
     })();`,
  ),
  '/big': html(
    '',
    `fetch('/api/bigresp').then(() => fetch('/api/bigreq', { method: 'POST',
       headers: { 'content-type': 'application/json' }, body: JSON.stringify({ blob: 'x'.repeat(${RAW_BODY_BYTES + 1000}) }) }));`,
  ),
  // A shop: sign in, then the orders, then one order.
  '/shop': html(
    `<input id="password" type="password"><button id="go" type="button">Sign in</button><p id="out"></p>`,
    `document.querySelector('#go').onclick = async () => {
       const password = document.querySelector('#password').value;
       const r = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
         body: JSON.stringify({ email: 'ada@example.com', password }) });
       const { token } = await r.json();
       const auth = { authorization: 'Bearer ' + token };
       const orders = await (await fetch('/api/orders', { headers: auth })).json();
       await fetch('/api/orders/' + orders.orders[0].id, { headers: auth });
       document.querySelector('#out').textContent = 'Signed in';
     };`,
  ),
  // Calls the API as soon as it loads, for a recording.
  '/auto': html(
    '<p>auto</p>',
    `fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
       body: JSON.stringify({ email: 'ada@example.com' }) })
       .then((r) => r.json()).then(({ token }) => fetch('/api/orders', { headers: { authorization: 'Bearer ' + token } }));`,
  ),
};

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => {
    raw += c;
  });
  req.on('end', () => {
    const url = req.url ?? '/';
    const path = url.split('?')[0] ?? '/';
    const json = (body: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(200, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(body));
    const page = PAGES[path];
    if (page) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    if (path === '/pic.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
    if (path === '/app.js')
      return res.writeHead(200, { 'content-type': 'application/javascript' }).end('window.x = 1');
    if (path === '/api/slow') return void setTimeout(() => json({ slow: true }), 350);
    if (path === '/api/a') return json({ a: 1 }, { 'set-cookie': `sid=${COOKIE_VALUE}; Path=/` });
    if (path === '/api/bigresp') return json({ blob: 'y'.repeat(RAW_BODY_BYTES + 1000) });
    if (path === '/api/session') {
      const body = JSON.parse(raw || '{}') as { password?: string };
      return json({
        token: ISSUED,
        signedIn: body.password === undefined || body.password === PASSWORD,
      });
    }
    if (path === '/api/orders') return json({ orders: [{ id: 'ord_20001', total: 12 }] });
    if (path === '/api/orders/ord_20001') return json({ id: 'ord_20001', status: 'paid' });
    json({ ok: true });
  });
});
let origin = '';
const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});
let pool: BrowserPool;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  // Closing Chromium takes a while on a busy machine.
}, 30_000);

describe('what the browser keeps about each request', () => {
  const contexts: BrowserContext[] = [];
  afterEach(async () => {
    for (const c of contexts.splice(0)) await c.close().catch(() => {});
  });
  const open = async (path: string, limit?: number) => {
    const context = await newBrowserContext(await pool.browser());
    contexts.push(context);
    const recorder = NetworkRecorder.for(context, limit ? { limit } : {});
    const page = await context.newPage();
    await page.goto(origin + path);
    await page.waitForLoadState('networkidle');
    await sleep(400);
    await recorder.flush();
    return recorder;
  };

  it('tags resource types, orders by start time and keeps cookie names only', async () => {
    const recorder = await open('/');
    const log = recorder.all();
    const by = (p: string) => log.find((x) => x.url.endsWith(p));
    expect(by('/api/a')?.resourceType).toBe('fetch');
    expect(by('/api/b')?.resourceType).toBe('fetch');
    expect(by('/pic.png')?.resourceType).toBe('image');
    expect(by('/app.js')?.resourceType).toBe('script');
    // The slow call was sent first and answered last: it sorts first, and its time covers the wait.
    expect(by('/api/slow')?.startedAt).toBeLessThanOrEqual(by('/api/fast')?.startedAt ?? 0);
    expect(by('/api/slow')?.timeMs).toBeGreaterThanOrEqual(300);
    expect(by('/api/a')?.startedAt).toBeLessThanOrEqual(by('/api/b')?.startedAt ?? 0);
    expect(by('/api/a')?.cookies?.set).toEqual(['sid']);
    expect(by('/api/b')?.cookies?.sent).toEqual(['sid']);
    expect(JSON.stringify(log)).not.toContain(COOKIE_VALUE);
  });

  it('a recording keeps every call; a run keeps the last 200 and counts what it lost', async () => {
    const long = await open('/many', RECORDING_NETWORK_LIMIT);
    const calls = long.all().filter((x) => x.url.includes('/api/n?'));
    expect(calls).toHaveLength(350);
    expect(calls.some((x) => x.url.endsWith('i=0'))).toBe(true);
    expect(long.droppedApi).toBe(0);

    const run = await open('/many');
    expect(run.all()).toHaveLength(NETWORK_LIMIT);
    expect(run.all().some((x) => x.url.endsWith('i=0'))).toBe(false);
    expect(run.droppedApi).toBeGreaterThanOrEqual(150);
  });

  it('a full log drops images and scripts before API calls', async () => {
    const recorder = await open('/mixed', 6);
    await sleep(600);
    expect(recorder.all().length).toBeLessThanOrEqual(6);
    expect(recorder.all().some((x) => x.url.endsWith('/api/first'))).toBe(true);
    expect(recorder.droppedApi).toBe(0);
  });

  it('a large body is cut and marked, not kept whole', async () => {
    const recorder = await open('/big');
    await sleep(400);
    const resp = recorder.all().find((x) => x.url.endsWith('/api/bigresp'));
    const req = recorder.all().find((x) => x.url.endsWith('/api/bigreq'));
    expect(resp?.responseTruncated).toBe(true);
    expect(Buffer.byteLength(resp?.responseBody ?? '')).toBeLessThanOrEqual(RAW_BODY_BYTES);
    expect(req?.requestTruncated).toBe(true);
    expect(Buffer.byteLength(req?.requestBody ?? '')).toBeLessThanOrEqual(RAW_BODY_BYTES);
  });
});

describe('drafts from a browser flow', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let environmentId: string;
  let n = 0;

  const setUp = async (env: Record<string, string> = {}) => {
    t = await makeAuthApp(env, undefined, undefined, { browserPool: pool });
    owner = (await setUpOwner(t)).agent;
    environmentId = (
      await owner
        .post('/api/environments')
        .send({
          name: 'Shop',
          baseUrl: origin,
          variables: [{ name: 'password', value: PASSWORD, secret: true }],
        })
        .expect(201)
    ).body.id;
  };
  afterEach(async () => {
    await (t?.app.locals.recorder as RecorderService | undefined)?.close();
    await t?.db.close();
  });
  const workflow = async (steps: unknown[]) =>
    (
      await owner
        .post('/api/workflows')
        .send({ name: `Flow ${++n}`, steps })
        .expect(201)
    ).body.id as string;
  const shopStep = () => ({
    id: 'shop',
    name: 'Sign in to the shop',
    type: 'browser',
    browser: {
      actions: [
        { type: 'navigate', url: `${origin}/shop` },
        { type: 'fill', selector: '#password', value: '{{password}}' },
        { type: 'click', selector: '#go' },
        { type: 'waitForSelector', selector: 'text=Signed in' },
      ],
    },
  });

  it('a capture run is a recorded run, and its draft chains the token without the password', async () => {
    await setUp();
    const id = await workflow([shopStep()]);
    // It really runs, so it needs confirming.
    await owner
      .post('/api/api-drafts/capture-run')
      .send({ workflowId: id, environmentId })
      .expect(400);
    const res = await owner
      .post('/api/api-drafts/capture-run')
      .send({ workflowId: id, environmentId, confirmedRun: true })
      .expect(200);
    const draft = res.body as ApiDraft;
    expect(draft).toMatchObject({ source: 'capture', sourceName: `Flow ${n}` });
    const shown = draft.calls.filter((c) => c.include);
    expect(shown.map((c) => c.name)).toEqual(['Create session', 'List orders', 'Get order']);
    expect(shown.every((c) => c.group.label === 'Sign in to the shop')).toBe(true);
    const [login, orders, order] = shown;
    expect(login?.body).toMatchObject({ password: expect.stringMatching(/^\{\{\w+\}\}$/) });
    expect(login?.extracts).toEqual([{ variable: 'token', jsonPath: '$.token' }]);
    expect(orders?.headers.authorization).toBe('Bearer {{token}}');
    expect(order?.path).toBe('/api/orders/{{orderId}}');
    const text = JSON.stringify(draft);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(ISSUED);
    // A normal run, in History.
    const runs = (await owner.get('/api/runs').expect(200)).body;
    expect(runs.total).toBe(1);
    expect(runs.runs[0]).toMatchObject({ status: 'passed', refId: id });
    expect((t.app.locals.browserSessions as RunSessions).active).toBe(0);

    // The same flow from the stored run: reduced quality.
    const fromRun = (
      await owner
        .post('/api/api-drafts/from-run')
        .send({ runId: runs.runs[0].id, stepIndex: 0 })
        .expect(200)
    ).body as ApiDraft;
    expect(fromRun.source).toBe('latest-run');
    expect(fromRun.warnings.map((w) => w.code)).toContain('reduced-quality');
    expect(fromRun.calls.some((c) => c.extracts.length || c.dependsOn.length)).toBe(false);
    expect(fromRun.calls.filter((c) => c.include).map((c) => c.name)).toEqual([
      'Create session',
      'List orders',
      'Get order',
    ]);
    expect(JSON.stringify(fromRun)).not.toContain(PASSWORD);
    // A step the run doesn't have.
    await owner
      .post('/api/api-drafts/from-run')
      .send({ runId: runs.runs[0].id, stepIndex: 3 })
      .expect(404);
  });

  it('a workflow without a browser step has nothing to capture', async () => {
    await setUp();
    const id = await workflow([
      {
        id: 'a',
        name: 'Ping',
        type: 'api',
        request: { method: 'GET', url: `${origin}/api/fast` },
      },
    ]);
    const res = await owner
      .post('/api/api-drafts/capture-run')
      .send({ workflowId: id, environmentId, confirmedRun: true })
      .expect(400);
    expect(res.body.error.message).toMatch(/no enabled browser step/i);
    expect((await owner.get('/api/runs').expect(200)).body.total).toBe(0);
  });

  it('a capture run cancelled while it waits in the queue answers at once', async () => {
    await setUp({ RUNVEY_MAX_CONCURRENT_RUNS: '1' });
    const busy = await workflow([
      {
        id: 'hold',
        name: 'Hold',
        type: 'browser',
        browser: { actions: [{ type: 'waitForTimeout', ms: 4000 }] },
      },
    ]);
    const holding = (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'workflow', id: busy } })
        .expect(202)
    ).body.runId as string;
    const id = await workflow([shopStep()]);
    const answer = owner
      .post('/api/api-drafts/capture-run')
      .send({ workflowId: id, environmentId, confirmedRun: true })
      .then((r) => r);
    let queued: string | undefined;
    for (let i = 0; i < 200 && !queued; i++) {
      const { runs } = (await owner.get('/api/runs').query({ refId: id }).expect(200)).body;
      queued = runs.find((r: { status: string }) => r.status === 'queued')?.id;
      if (!queued) await sleep(20);
    }
    expect(queued).toBeDefined();
    await owner.post(`/api/runs/${queued}/cancel`).expect(200);
    const res = await Promise.race([answer, sleep(2000).then(() => null)]);
    expect(res?.status).toBe(200);
    const draft = res?.body as ApiDraft;
    expect(draft.calls).toEqual([]);
    expect(draft.warnings.map((w) => w.code)).toContain('capture-incomplete');
    await owner.post(`/api/runs/${holding}/cancel`).expect(200);
  });

  it('a recording gives a draft of the calls behind it', async () => {
    await setUp();
    const started = await owner
      .post('/api/recordings')
      .send({ startUrl: `${origin}/auto` })
      .expect(201);
    const id = started.body.id as string;
    // Not while it is still recording.
    await sleep(800);
    await owner.post(`/api/recordings/${id}/api-draft`).send({}).expect(409);
    await owner.post(`/api/recordings/${id}/stop`).expect(200);
    const draft = (await owner.post(`/api/recordings/${id}/api-draft`).send({}).expect(200))
      .body as ApiDraft;
    expect(draft.source).toBe('recording');
    expect(draft.sourceName).toBe(`Recording of ${new URL(origin).host}`);
    const shown = draft.calls.filter((c) => c.include);
    expect(shown.map((c) => c.name)).toEqual(['Create session', 'List orders']);
    expect(shown[0]?.group.label).toBe('Open /auto');
    expect(shown[1]?.headers.authorization).toBe('Bearer {{token}}');
    expect(JSON.stringify(draft)).not.toContain(ISSUED);
    // Signed out, nothing.
    await request(t.app).post(`/api/recordings/${id}/api-draft`).send({}).expect(401);
  });
});
