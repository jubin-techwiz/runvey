import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import type { RunSessions } from '../../src/browser/run-sessions.ts';
import { MemoryScreenshots } from '../../src/browser/screenshot-sink.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebApp, type WebApp } from '../fixtures/web-app.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from '../support/auth.ts';

// Browser steps run end to end: started over the API, executed in real headless Chromium against
// the fixture pages, stored and streamed masked.

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = 'Hunter2-Very-Secret';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});

let web: WebApp;
let other: string; // the same pages under another host name
let pool: BrowserPool;
beforeAll(async () => {
  web = await startWebApp();
  other = web.url.replace('127.0.0.1', 'localhost');
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});

describe('browser steps', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let shots: MemoryScreenshots;

  const setUp = async (env: Record<string, string> = {}) => {
    shots = new MemoryScreenshots();
    t = await makeAuthApp(env, undefined, undefined, { browserPool: pool, screenshots: shots });
    owner = (await setUpOwner(t)).agent;
  };
  afterEach(async () => {
    await t?.db.close();
  });

  const environment = async () =>
    (
      await owner
        .post('/api/environments')
        .send({
          name: `Env ${crypto.randomUUID().slice(0, 6)}`,
          baseUrl: web.url,
          variables: [{ name: 'password', value: PASSWORD, secret: true }],
        })
        .expect(201)
    ).body.id as string;

  let n = 0;
  const browserStep = (browser: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
    id: `b${++n}`,
    name: `Browser ${n}`,
    type: 'browser',
    browser,
    ...over,
  });
  const workflow = async (steps: unknown[]) =>
    (
      await owner
        .post('/api/workflows')
        .send({ name: `Flow ${++n}`, steps })
        .expect(201)
    ).body.id as string;
  const start = async (id: string, extra: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'workflow', id }, ...extra })
        .expect(202)
    ).body.runId as string;
  const statusOf = async (id: string) =>
    (await owner.get(`/api/runs/${id}`).expect(200)).body.status as string;
  const finished = async (id: string) => {
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${id}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error(`run ${id} did not finish`);
  };
  const sessions = () => t.app.locals.browserSessions as RunSessions;

  it('a recorded login flow passes and extracts a token', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'fill', selector: '#email', value: 'ada@example.com' },
          { type: 'fill', selector: '#password', value: '{{password}}' },
          { type: 'click', selector: '#sign-in' },
          { type: 'waitForResponse', urlContains: '/api/login' },
        ],
        extracts: [
          { variable: 'token', source: 'response', urlContains: '/api/login', jsonPath: '$.token' },
          { variable: 'heading', source: 'dom', selector: '#out' },
        ],
      }),
      // The token reaches the next step.
      browserStep({ actions: [{ type: 'navigate', url: `${web.url}/whoami?t={{token}}` }] }),
    ]);
    const run = await finished(await start(id, { environmentId }));
    expect(run.status).toBe('passed');
    const [login, next] = run.steps;
    expect(login).toMatchObject({
      type: 'browser',
      status: 'passed',
      request: null,
      response: null,
    });
    expect(login.browser.actions.map((a: { status: string }) => a.status)).toEqual(
      Array(5).fill('passed'),
    );
    // Shown masked by its name; used for real.
    expect(login.extracted.token).toBe('[REDACTED]');
    expect(login.extracted.heading).toBe('Signed in as ada@example.com');
    expect(next.browser.finalUrl).toBe(`${web.url}/whoami?t=tok-ada-1001`);
    const call = login.browser.network.find((e: { url: string }) => e.url.endsWith('/api/login'));
    expect(call).toMatchObject({ method: 'POST', status: 200, resourceType: 'fetch' });
    expect(call.responseBody).toContain('tok-ada-1001');
    expect(login.browser.finalUrl).toBe(`${web.url}/login`);
  });

  it('a secret is typed only on its own hosts', async () => {
    await setUp();
    const environmentId = await environment();
    const typeAndRead = (url: string, variable: string) =>
      browserStep(
        {
          actions: [
            { type: 'navigate', url },
            { type: 'fill', selector: '#password', value: '{{password}}' },
          ],
          extracts: [{ variable, source: 'dom', selector: '#password', from: 'value' }],
        },
        { continueOnFailure: true },
      );
    const id = await workflow([
      typeAndRead(`${web.url}/login`, 'here'),
      typeAndRead(`${other}/login`, 'elsewhere'),
      // Redirected from a trusted host to another one.
      typeAndRead(`${web.url}/to-other`, 'redirected'),
    ]);
    const run = await finished(await start(id, { environmentId }));
    const [here, elsewhere, redirected] = run.steps;
    // Typed for real (and so shown masked).
    expect(here.extracted.here).toBe('[REDACTED]');
    expect(here.warnings).toEqual([]);
    // Elsewhere, the action that would type it fails, saying why, and the field stays empty.
    const host = new URL(other).host;
    const withheld = `Action #2 (fill) failed: {{password}} wasn't typed: ${host} isn't one of `;
    expect(elsewhere.status).toBe('failed');
    expect(elsewhere.error).toContain(withheld);
    expect(elsewhere.error).toMatch(/Env \w+'s hosts\. Add it under Trusted hosts\.$/);
    expect(elsewhere.extracted.elsewhere).toBe('');
    expect(redirected.browser.finalUrl).toBe(`${other}/login`);
    expect(redirected.status).toBe('failed');
    expect(redirected.error).toContain(withheld);
    expect(redirected.extracted.redirected).toBe('');
    expect(JSON.stringify(run)).not.toContain(PASSWORD);
  });

  const withWebApp = async () =>
    (
      await owner
        .post('/api/environments')
        .send({
          name: `Env ${crypto.randomUUID().slice(0, 6)}`,
          variables: [{ name: 'password', value: PASSWORD, secret: true }],
          webApps: [{ name: 'shop', url: web.url }],
        })
        .expect(201)
    ).body.id as string;

  it('navigate to {{shop}} opens the web app', async () => {
    await setUp();
    const environmentId = await withWebApp();
    const id = await workflow([
      browserStep({ actions: [{ type: 'navigate', url: '{{shop}}/login' }] }),
    ]);
    const run = await finished(await start(id, { environmentId }));
    expect(run.steps[0].status).toBe('passed');
    expect(run.steps[0].browser.finalUrl).toBe(`${web.url}/login`);
  });

  it('an environment secret types only on its web apps', async () => {
    await setUp();
    const environmentId = await withWebApp();
    const typeAndRead = (url: string, variable: string) =>
      browserStep(
        {
          actions: [
            { type: 'navigate', url },
            { type: 'fill', selector: '#password', value: '{{password}}' },
          ],
          extracts: [{ variable, source: 'dom', selector: '#password', from: 'value' }],
        },
        { continueOnFailure: true },
      );
    const id = await workflow([
      typeAndRead('{{shop}}/login', 'here'),
      typeAndRead(`${other}/login`, 'elsewhere'),
    ]);
    const run = await finished(await start(id, { environmentId }));
    const [here, elsewhere] = run.steps;
    expect(here.status).toBe('passed');
    expect(here.extracted.here).toBe('[REDACTED]');
    expect(elsewhere.status).toBe('failed');
    expect(elsewhere.error).toContain(
      `Action #2 (fill) failed: {{password}} wasn't typed: ${new URL(other).host} isn't one of `,
    );
    expect(JSON.stringify(run)).not.toContain(PASSWORD);
  });

  it('browser results never store a secret', async () => {
    await setUp();
    const environmentId = await environment();
    const ws = (await workspacesOf(owner)).personal.id;
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/echo?t={{password}}` },
          { type: 'waitForResponse', urlContains: '/api/echo' },
          {
            type: 'evaluate',
            expression: "throw new Error('saw ' + new URLSearchParams(location.search).get('t'))",
          },
        ],
      }),
    ]);
    const runId = await start(id, { environmentId });
    const run = await finished(runId);
    expect(run.status).toBe('failed');
    const step = run.steps[0];
    const stored = JSON.stringify(run);
    expect(stored).not.toContain(PASSWORD);
    expect(step.browser.finalUrl).toBe(`${web.url}/echo?t=[REDACTED]`);
    expect(step.error).toMatch(/^Action #3 \(evaluate\) failed: .*saw \[REDACTED\]/);
    expect(step.browser.console).toContainEqual({ level: 'log', text: 'token is [REDACTED]' });
    const echo = step.browser.network.find((e: { url: string }) => e.url.includes('/api/echo'));
    expect(echo.url).toContain('[REDACTED]');
    expect(echo.responseBody).toContain('[REDACTED]');

    // The live replay is masked too.
    const events = await owner
      .get(`/api/workspaces/${ws}/runs/${runId}/events`)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.on('data', (chunk: Buffer) => {
          text += chunk.toString();
        });
        res.on('end', () => done(null, text));
      });
    expect(String(events.body)).toContain('step-complete');
    expect(String(events.body)).not.toContain(PASSWORD);
  });

  it('browser steps in one run share cookies, and a new run starts clean', async () => {
    await setUp();
    const who = browserStep({
      actions: [{ type: 'navigate', url: `${web.url}/whoami` }],
      extracts: [{ variable: 'who', source: 'dom', selector: '#who' }],
    });
    const both = await workflow([
      browserStep({ actions: [{ type: 'navigate', url: `${web.url}/set-cookie` }] }),
      who,
    ]);
    const first = await finished(await start(both));
    expect(first.steps[1].extracted.who).toBe('session=abc123');
    expect(first.steps[0].browser.network[0].cookies).toEqual({ sent: [], set: ['session'] });
    const alone = await workflow([{ ...who, id: 'again' }]);
    const second = await finished(await start(alone));
    expect(second.steps[0].extracted.who).toBe('nobody');
    expect(sessions().active).toBe(0);
  });

  it('a failing action fails the step, skips the rest, and takes a failure screenshot', async () => {
    await setUp();
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'click', selector: '#missing', timeoutMs: 300 },
          { type: 'fill', selector: '#email', value: 'ada@example.com' },
        ],
      }),
    ]);
    const run = await finished(await start(id));
    expect(run.status).toBe('failed');
    const step = run.steps[0];
    expect(step.status).toBe('failed');
    expect(step.error).toMatch(/^Action #2 \(click\) failed: /);
    expect(step.browser.actions.map((a: { status: string }) => a.status)).toEqual([
      'passed',
      'failed',
      'skipped',
    ]);
    expect(step.browser.actions[1].screenshot).toBe(1);
    expect(step.browser.screenshots).toEqual([
      { n: 1, name: 'Action 2 failed', actionIndex: 1, kind: 'failure' },
    ]);
    const shot = shots.list(run.id)[0];
    // A JPEG.
    expect(shot?.jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('continueOnFailure keeps going and the step still fails', async () => {
    await setUp();
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'click', selector: '#missing', timeoutMs: 300, continueOnFailure: true },
          { type: 'fill', selector: '#email', value: 'ada@example.com' },
        ],
      }),
    ]);
    const step = (await finished(await start(id))).steps[0];
    expect(step.status).toBe('failed');
    expect(step.browser.actions.map((a: { status: string }) => a.status)).toEqual([
      'passed',
      'failed',
      'passed',
    ]);
  });

  it('cancel stops a browser step and closes its context', async () => {
    await setUp();
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'waitForTimeout', ms: 60_000 },
        ],
      }),
    ]);
    const runId = await start(id);
    for (let i = 0; i < 400 && sessions().active === 0; i++) await sleep(25);
    expect(await statusOf(runId)).toBe('running');
    await sleep(300);
    const asked = Date.now();
    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    const run = await finished(runId);
    expect(Date.now() - asked).toBeLessThan(5000);
    expect(run.status).toBe('cancelled');
    expect(run.steps[0]).toMatchObject({ status: 'error', error: 'Cancelled.' });
    expect(sessions().active).toBe(0);
  });

  it('the run time limit ends a browser step that is still going', async () => {
    await setUp({ RUNVEY_RUN_MAX_SECONDS: '10' });
    const id = await workflow([
      browserStep({
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'waitForTimeout', ms: 120_000 },
        ],
      }),
    ]);
    const started = Date.now();
    const run = await finished(await start(id));
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(run.status).toBe('failed');
    expect(run.steps[0]).toMatchObject({ status: 'error' });
    expect(run.steps[0].error).toMatch(/time limit of 0.2 minutes/);
    expect(sessions().active).toBe(0);
  }, 40_000);

  it('browser pacing from the run overrides the step', async () => {
    await setUp();
    const id = await workflow([
      browserStep({
        settings: { pacing: 'natural' },
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'fill', selector: '#email', value: 'ada@example.com' },
          { type: 'fill', selector: '#password', value: 'x', pauseBeforeMs: 1500 },
        ],
      }),
    ]);
    const gap = async (extra: Record<string, unknown>) => {
      const run = await finished(await start(id, extra));
      const [, first, second] = run.steps[0].browser.actions;
      return second.startedAt - (first.startedAt + first.durationMs);
    };
    expect(await gap({})).toBeGreaterThanOrEqual(1500);
    expect(await gap({ browserPacing: 'instant' })).toBeLessThan(1000);
  });
});
