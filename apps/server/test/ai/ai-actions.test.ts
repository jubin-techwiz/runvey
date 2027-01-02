import { CreateTestCaseRequest } from '@runvey/contracts';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FakeProvider } from '../../src/ai/providers/fake.ts';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { MemoryScreenshots } from '../../src/browser/screenshot-sink.ts';
import type { RecorderService } from '../../src/recorder/recorder-service.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebApp, type WebApp } from '../fixtures/web-app.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 1 << 24,
});
const explain = {
  summary: 'The status changed.',
  category: 'app',
  evidence: ['200, not 500'],
  fixes: [],
};

let web: WebApp;
let pool: BrowserPool;
let t: AuthTestApp | undefined;
let owner: Agent;
let team: string;
beforeAll(async () => {
  web = await startWebApp();
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});
afterEach(async () => {
  await t?.db.close();
  t = undefined;
});

async function setUp() {
  const app = await makeAuthApp({ RUNVEY_AI_FAKE: '1' }, undefined, undefined, {
    browserPool: pool,
    screenshots: new MemoryScreenshots(),
  });
  t = app;
  owner = (await setUpOwner(app)).agent;
  team = (await owner.post('/api/workspaces').send({ name: 'QA' }).expect(201)).body.id;
  await owner
    .post('/api/instance/ai/providers')
    .send({
      preset: 'anthropic',
      label: 'Claude',
      apiKey: 'k'.repeat(30),
      model: 'claude-opus-5-5',
    })
    .expect(201);
  return app;
}
const fake = () => t?.app.locals.aiFake as FakeProvider;
const sent = () => fake().lastInput?.messages[0]?.content ?? '';
const action = (name: string, body: Record<string, unknown>, agent: Agent = owner) =>
  agent
    .post(`/api/ai/actions/${name}`)
    .set(WS, team)
    .send({ action: name, ...body });

async function finished(runId: string) {
  for (let i = 0; i < 1200; i++) {
    const res = await owner.get(`/api/runs/${runId}`).set(WS, team).expect(200);
    if (FINAL.has(res.body.status)) return res.body;
    await sleep(25);
  }
  throw new Error('run did not finish');
}
const runOf = async (kind: string, id: string) =>
  finished(
    (await owner.post('/api/runs').set(WS, team).send({ target: { kind, id } }).expect(202)).body
      .runId,
  );

// A test that passes, then fails once its assertion expects 500.
async function failingTestRun() {
  const test = await owner
    .post('/api/test-cases')
    .set(WS, team)
    .send({
      name: 'Login page answers',
      request: { method: 'GET', url: `${web.url}/login` },
      assertions: [{ type: 'status', op: 'equals', expected: 200 }],
    })
    .expect(201);
  const passed = await runOf('test-case', test.body.id);
  expect(passed.status).toBe('passed');
  await owner
    .patch(`/api/test-cases/${test.body.id}`)
    .set(WS, team)
    .send({ assertions: [{ type: 'status', op: 'equals', expected: 500 }] })
    .expect(200);
  const failed = await runOf('test-case', test.body.id);
  expect(failed.status).toBe('failed');
  return { testId: test.body.id as string, run: failed };
}

async function failingBrowserRun() {
  const wf = await owner
    .post('/api/workflows')
    .set(WS, team)
    .send({
      name: 'Sign in flow',
      steps: [
        {
          id: 'b1',
          name: 'Sign in',
          type: 'browser',
          browser: {
            actions: [
              { type: 'navigate', url: `${web.url}/login` },
              {
                type: 'click',
                selector: '#sign-in-old',
                fallbackSelectors: ['.old-button'],
                timeoutMs: 300,
              },
            ],
          },
        },
      ],
    })
    .expect(201);
  return { workflowId: wf.body.id as string, run: await runOf('workflow', wf.body.id) };
}

describe('AI actions', () => {
  it('explain returns a proposal and stores it; a second call is cached; fresh makes a new call', async () => {
    await setUp();
    const { run } = await failingTestRun();
    fake().script('explain-failure', explain);
    const subject = { runId: run.id, stepIndex: 0 };
    const first = await action('explain-failure', { subject }).expect(200);
    expect(first.body).toMatchObject({
      feature: 'explain-failure',
      proposal: explain,
      cached: false,
      warnings: [],
    });
    expect(fake().calls).toBe(1);
    const again = await action('explain-failure', { subject }).expect(200);
    expect(again.body).toMatchObject({
      resultId: first.body.resultId,
      cached: true,
      proposal: explain,
    });
    expect(fake().calls).toBe(1);
    fake().script('explain-failure', explain);
    const fresh = await action('explain-failure', { subject, fresh: true }).expect(200);
    expect(fresh.body.cached).toBe(false);
    expect(fake().calls).toBe(2);
  }, 30_000);

  it("explain's context has the assertion's expected and actual and the previous passing run", async () => {
    await setUp();
    const { run } = await failingTestRun();
    await action('explain-failure', { subject: { runId: run.id, stepIndex: 0 } }).expect(200);
    const ctx = sent();
    expect(ctx).toContain('Login page answers');
    expect(ctx).toMatch(/expected[^\n]*500/i);
    expect(ctx).toMatch(/actual[^\n]*200/i);
    expect(ctx).toMatch(/previous passing run/i);
    expect(ctx).toContain('<response>');
  }, 30_000);

  it("a browser failure's context has the snapshot and the failed selector", async () => {
    await setUp();
    const { run } = await failingBrowserRun();
    fake().script('fix-selector', {
      candidates: [{ selector: '#sign-in', reason: 'The button.' }],
    });
    const res = await action('fix-selector', {
      subject: { runId: run.id, stepIndex: 0, actionIndex: 1 },
    }).expect(200);
    expect(res.body.proposal.candidates[0].selector).toBe('#sign-in');
    const ctx = sent();
    expect(ctx).toContain('#sign-in-old');
    expect(ctx).toContain('.old-button');
    expect(ctx).toContain('<page_snapshot>');
    expect(ctx).toContain('button "Sign in"');
    await action('explain-failure', { subject: { runId: run.id, stepIndex: 0 } }).expect(200);
    expect(sent()).toContain('button "Sign in"');
  }, 30_000);

  it('Fix with AI finds a step inside a nested workflow', async () => {
    await setUp();
    const { workflowId } = await failingBrowserRun();
    const outer = await owner
      .post('/api/workflows')
      .set(WS, team)
      .send({
        name: 'Outer',
        steps: [
          {
            id: 'o1',
            name: 'Open the site',
            type: 'browser',
            browser: { actions: [{ type: 'navigate', url: `${web.url}/login` }] },
          },
          { id: 'o2', name: 'Sign in', type: 'workflow', workflowId },
        ],
      })
      .expect(201);
    const run = await runOf('workflow', outer.body.id);
    expect(run.status).toBe('failed');
    fake().script('fix-selector', {
      candidates: [{ selector: '#sign-in', reason: 'The button.' }],
    });
    await action('fix-selector', {
      subject: { runId: run.id, parentIndex: 1, stepIndex: 0, actionIndex: 1 },
    }).expect(200);
    const ctx = sent();
    expect(ctx).toContain('click, failed, selector #sign-in-old');
    expect(ctx).toContain('As saved: selector #sign-in-old; fallbacks .old-button');
  }, 30_000);

  it('out-of-range references are dropped', async () => {
    await setUp();
    const { run } = await failingBrowserRun();
    fake().script('explain-failure', {
      ...explain,
      fixes: [
        {
          description: 'Use the new id.',
          change: { kind: 'selector', stepId: 'b1', actionIndex: 1, selector: '#sign-in' },
        },
        {
          description: 'Bad one.',
          change: { kind: 'selector', stepId: 'b1', actionIndex: 99, selector: '#x' },
        },
        { description: 'Bad step.', change: { kind: 'timeout', stepId: 'nope', timeoutMs: 5000 } },
      ],
    });
    const res = await action('explain-failure', {
      subject: { runId: run.id, stepIndex: 0 },
    }).expect(200);
    expect(res.body.proposal.fixes.map((f: { description: string }) => f.description)).toEqual([
      'Use the new id.',
    ]);
    expect(res.body.warnings).toEqual([
      "A suggestion pointed at a step that isn't there, so it was left out.",
    ]);
  }, 30_000);

  it('a viewer may explain, not fix', async () => {
    const app = await setUp();
    const { run } = await failingBrowserRun();
    const viewer = await invitePerson(app, owner, 'vee', { workspaceId: team, role: 'viewer' });
    await action(
      'explain-failure',
      { subject: { runId: run.id, stepIndex: 0 } },
      viewer.agent,
    ).expect(200);
    await action(
      'fix-selector',
      { subject: { runId: run.id, stepIndex: 0, actionIndex: 1 } },
      viewer.agent,
    ).expect(403);
  }, 30_000);

  it("improve-recording redacts the recording's secrets", async () => {
    const app = await setUp();
    const recorder = app.app.locals.recorder as RecorderService;
    const SECRET = 'Rec0rded-pass-word';
    vi.spyOn(recorder, 'get').mockReturnValue({ id: 'rec1' } as never);
    vi.spyOn(recorder, 'recordedSecrets').mockReturnValue(new Map([['password', SECRET]]));
    fake().script('improve-recording', {
      edits: [
        { kind: 'remove', indexes: [1], why: 'A duplicate click.' },
        { kind: 'remove', indexes: [7], why: 'Out of range.' },
      ],
    });
    const res = await action('improve-recording', {
      subject: {
        recordingId: 'rec1',
        actions: [
          { type: 'navigate', url: `${web.url}/login` },
          { type: 'fill', selector: '#password', value: SECRET },
        ],
      },
    }).expect(200);
    expect(sent()).not.toContain(SECRET);
    expect(res.body.proposal.edits).toHaveLength(1);
    expect(res.body.warnings).toHaveLength(1);
  }, 30_000);

  it('generate-tests drafts validate as test cases', async () => {
    await setUp();
    await owner
      .post('/api/imports')
      .set(WS, team)
      .send({
        content: JSON.stringify({
          openapi: '3.1.0',
          info: { title: 'Pets', version: '1' },
          paths: {
            '/pets': {
              get: { operationId: 'listPets', responses: { '200': { description: 'ok' } } },
            },
          },
        }),
      })
      .expect(201);
    const api = (await owner.get('/api/apis').set(WS, team).expect(200)).body.apis[0];
    const res = await action('generate-tests', {
      subject: { apiId: api.id, operationId: 'listPets' },
    }).expect(200);
    for (const d of res.body.proposal.drafts) {
      expect(CreateTestCaseRequest.safeParse({ ...d, apiId: api.id }).success).toBe(true);
    }
    expect(sent()).toContain('/pets');
  }, 30_000);

  it('a deleted run takes its results with it', async () => {
    await setUp();
    const { run } = await failingTestRun();
    fake().script('explain-failure', explain);
    await action('explain-failure', { subject: { runId: run.id, stepIndex: 0 } }).expect(200);
    await owner.delete(`/api/runs/${run.id}`).set(WS, team).expect(200);
    const { rowsOf } = await import('../../src/db/client.ts');
    const { sql } = await import('drizzle-orm');
    const rows = await rowsOf<{ n: string }>(
      (t as AuthTestApp).db.db,
      sql`select count(*) as n from ai_results where subject_id = ${run.id}`,
    );
    expect(Number(rows[0]?.n)).toBe(0);
  }, 30_000);
});
