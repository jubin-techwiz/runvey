import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BrowserOperation, type RunEvent, type WorkflowStep } from '@runvey/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { netPolicyFrom } from '../../src/config/env.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { workspaces } from '../../src/db/schema/index.ts';
import { runSequence, runTestCase } from '../../src/execution/executor.ts';
import { RequestRunner } from '../../src/execution/request-runner.ts';
import { createRunBudget, type RunLimits } from '../../src/execution/run-budget.ts';
import { createRunContext, type RunContextInput } from '../../src/execution/run-context.ts';
import { createStepRegistry, type LoadedWorkflow } from '../../src/execution/step-registry.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import type { RunEnvironment } from '../../src/services/environment-service.ts';
import { createTestDb } from '../support/db.ts';
import { testEnv } from '../support/env.ts';
import { testKeyring } from '../support/keyring.ts';

const SECRET = 'Sup3r-Secret-Token-77';
const WS = crypto.randomUUID();
let h: DbHandle;
let base = '';
const seen: string[] = [];
const server = http.createServer((req, res) => {
  seen.push(req.url ?? '');
  if (req.url === '/missing') return res.writeHead(404).end('nope');
  if (req.url === '/user') {
    return res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ id: 7, name: 'Ada' }));
  }
  res
    .writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify({ url: req.url, auth: req.headers.authorization ?? null }));
});

const env = (): RunEnvironment => ({
  id: crypto.randomUUID(),
  workspaceId: WS,
  name: 'Local',
  baseUrl: base,
  variables: [
    { name: 'token', value: SECRET, secret: true },
    { name: 'a', value: 'env', secret: false },
    { name: 'b', value: 'env', secret: false },
    { name: 'c', value: 'env', secret: false },
    { name: 'd', value: 'env', secret: false },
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
});

const common = { enabled: true, continueOnFailure: false };
const api = (id: string, url: string, over: Partial<WorkflowStep> = {}): WorkflowStep =>
  ({
    ...common,
    id,
    name: id,
    type: 'api',
    apiId: null,
    request: { method: 'GET', url, pathParams: {}, query: {}, headers: {} },
    assertions: [{ type: 'status', op: 'equals', expected: 200 }],
    extracts: [],
    poll: null,
    ...over,
  }) as WorkflowStep;
const setVar = (id: string, name: string, value: string, over: Partial<WorkflowStep> = {}) =>
  ({
    ...common,
    id,
    name: id,
    type: 'transform',
    transform: { op: 'set-variable', variables: [{ name, value }] },
    extracts: [],
    ...over,
  }) as WorkflowStep;
const transform = (id: string, t: unknown, extracts: unknown[] = []): WorkflowStep =>
  ({
    ...common,
    continueOnFailure: true,
    id,
    name: id,
    type: 'transform',
    transform: t,
    extracts,
  }) as WorkflowStep;
const nested = (id: string, workflowId: string): WorkflowStep => ({
  ...common,
  id,
  name: id,
  type: 'workflow',
  workflowId,
});

const workflows = new Map<string, LoadedWorkflow>();
let registry: ReturnType<typeof createStepRegistry>;
const limits: RunLimits = { maxSteps: 100, maxDepth: 5, maxSeconds: 60 };

async function run(
  steps: WorkflowStep[],
  input: Partial<RunContextInput> = {},
  runLimits: RunLimits = limits,
) {
  const events: RunEvent[] = [];
  const ctx = createRunContext({ env: env(), ...input });
  const io = {
    emit: (e: RunEvent) => events.push(e),
    signal: new AbortController().signal,
    budget: createRunBudget(runLimits),
    path: [],
    registry,
  };
  const out = await runInWorkspace(
    { workspaceId: WS, role: 'owner', actor: { kind: 'system', name: 't' } },
    () => runSequence(steps, ctx, io),
  );
  return { steps: out.steps, resumeAt: out.resumeAt, events, ctx };
}

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  h = await createTestDb();
  await h.db.insert(workspaces).values({ id: WS, name: 'W', kind: 'team' });
  const runner = new RequestRunner({
    db: h.db,
    keyring: testKeyring,
    guard: createNetGuard(netPolicyFrom(testEnv)),
  });
  registry = createStepRegistry({ runner, loadWorkflow: async (id) => workflows.get(id) });
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await h?.close();
});

describe('sequence executor', () => {
  it('a failure skips the rest unless continueOnFailure', async () => {
    const stopped = await run([api('one', '/missing'), api('two', '/ok')]);
    expect(stopped.steps.map((s) => s.status)).toEqual(['failed', 'skipped']);
    expect(stopped.steps[0]?.assertions[0]?.detail).toBe('expected 200, got 404');
    expect(stopped.steps[1]?.disabled).toBe(false);
    expect(stopped.events.map((e) => e.type)).toEqual(['step-start', 'step-complete', 'step-skip']);

    const kept = await run([
      api('one', '/missing', { continueOnFailure: true }),
      api('two', '/ok'),
    ]);
    expect(kept.steps.map((s) => s.status)).toEqual(['failed', 'passed']);
  });

  it('disabled steps are skipped and not counted', async () => {
    seen.length = 0;
    const r = await run([api('off', '/off', { enabled: false }), api('on', '/on')]);
    expect(r.steps.map((s) => [s.status, s.disabled])).toEqual([
      ['skipped', true],
      ['passed', false],
    ]);
    expect(seen).toEqual(['/on']);
    const start = r.events.find((e) => e.type === 'step-start');
    expect(start).toMatchObject({ path: [1], total: 1 });
  });

  it('extracts flow to later steps', async () => {
    seen.length = 0;
    const r = await run([
      api('user', '/user', { extracts: [{ variable: 'id', jsonPath: '$.id' }] }),
      api('next', '/echo/{{id}}'),
    ]);
    expect(r.steps[0]?.extracted).toEqual({ id: '7' });
    expect(seen).toEqual(['/user', '/echo/7']);
  });

  it('variables layer in order', async () => {
    seen.length = 0;
    await run(
      [
        api('user', '/user', { extracts: [{ variable: 'd', jsonPath: '$.id' }] }),
        api('echo', '/echo/{{a}}-{{b}}-{{c}}-{{d}}'),
      ],
      {
        workflowVars: [
          { name: 'b', value: 'wf' },
          { name: 'c', value: 'wf' },
          { name: 'd', value: 'wf' },
        ],
        runtimeVars: { c: 'rt', d: 'rt' },
      },
    );
    expect(seen[1]).toBe('/echo/env-wf-rt-7');
  });

  it('jwt-decode, json-parse, set-variable and js-expr', async () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'u1', n: 2 })).toString('base64url');
    const r = await run(
      [
        transform('set', {
          op: 'set-variable',
          variables: [{ name: 'greeting', value: 'hi {{who}}' }],
        }),
        transform('jwt', { op: 'jwt-decode', input: '{{jwt}}' }, [
          { variable: 'sub', jsonPath: '$.sub' },
        ]),
        transform('bad-jwt', { op: 'jwt-decode', input: 'abc' }),
        transform('json', { op: 'json-parse', input: '{"a":{"b":3}}' }, [
          { variable: 'b', jsonPath: '$.a.b' },
        ]),
        transform('obj', { op: 'js-expr', expression: '({ total: Number(n) * 2 })' }),
        transform('plain', { op: 'js-expr', expression: '1 + 1' }),
        transform('throws', { op: 'js-expr', expression: "throw new Error('nope')" }),
      ],
      { runtimeVars: { who: 'you', jwt: `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`, n: '21' } },
    );
    const by = Object.fromEntries(r.steps.map((s) => [s.stepId, s]));
    expect(by.set).toMatchObject({
      status: 'passed',
      type: 'transform',
      extracted: { greeting: 'hi you' },
    });
    expect(by.jwt).toMatchObject({ status: 'passed', extracted: { sub: 'u1' } });
    expect(by['bad-jwt']).toMatchObject({
      status: 'error',
      error: "This isn't a JWT (expected three parts).",
    });
    expect(by.json?.extracted).toEqual({ b: '3' });
    expect(by.obj?.extracted).toEqual({ total: '42' });
    expect(by.plain?.extracted).toEqual({ result: '2' });
    expect(by.throws?.status).toBe('error');
    expect(by.throws?.error).toContain('nope');
  });

  it('a browser step is not available yet', async () => {
    const r = await run([
      {
        ...common,
        id: 'b',
        name: 'Open page',
        type: 'browser',
        browser: BrowserOperation.parse({ actions: [] }),
      },
    ]);
    expect(r.steps[0]).toMatchObject({
      status: 'error',
      type: 'browser',
      error: "This step type isn't available yet.",
    });
  });

  it('nested workflows run on a copy and return extracts', async () => {
    workflows.set('w-child', {
      id: 'w-child',
      name: 'Child',
      variables: [{ name: 'local', value: 'L' }],
      steps: [setVar('inner', 'inner', '{{outer}}-{{local}}')],
    });
    const r = await run(
      [nested('call', 'w-child'), setVar('after', 'seen', '{{inner}}|{{local}}')],
      { runtimeVars: { outer: 'O' } },
    );
    expect(r.steps[0]).toMatchObject({
      type: 'workflow',
      status: 'passed',
      extracted: { inner: 'O-L' },
    });
    expect(r.steps[0]?.children.map((c) => c.stepId)).toEqual(['inner']);
    // The child's own variable stays in the child: unresolved here, so empty with a warning.
    expect(r.steps[1]?.extracted).toEqual({ seen: 'O-L|' });
    expect(r.steps[1]?.warnings.join(' ')).toContain('local');
    expect(r.events.filter((e) => e.type === 'step-complete').map((e) => e.path)).toEqual([
      [0, 0],
      [0],
      [1],
    ]);
  });

  it('circular nesting is an error step', async () => {
    workflows.set('w-a', { id: 'w-a', name: 'A', variables: [], steps: [nested('to-b', 'w-b')] });
    workflows.set('w-b', { id: 'w-b', name: 'B', variables: [], steps: [nested('to-a', 'w-a')] });
    const r = await run(workflows.get('w-a')?.steps ?? [], { callers: [{ id: 'w-a', name: 'A' }] });
    expect(r.steps[0]?.status).toBe('failed');
    expect(r.steps[0]?.children[0]).toMatchObject({
      status: 'error',
      error: 'This workflow calls itself (A → B → A).',
    });
  });

  it('a deleted nested workflow is an error step', async () => {
    const r = await run([nested('gone', 'w-deleted')]);
    expect(r.steps[0]).toMatchObject({
      status: 'error',
      error: 'The workflow this step runs was deleted.',
    });
  });

  it('nesting deeper than the limit is an error step', async () => {
    workflows.set('w-deep', {
      id: 'w-deep',
      name: 'Deep',
      variables: [],
      steps: [setVar('x', 'x', '1')],
    });
    const r = await run(
      [nested('down', 'w-deep')],
      { callers: [{ id: 'root', name: 'Root' }] },
      {
        ...limits,
        maxDepth: 1,
      },
    );
    expect(r.steps[0]).toMatchObject({
      status: 'error',
      error: 'Workflows are nested more than 1 deep.',
    });
  });

  it('step budget stops the run', async () => {
    const many = [1, 2, 3, 4, 5].map((n) =>
      setVar(`s${n}`, `v${n}`, 'x', { continueOnFailure: true }),
    );
    const r = await run(many, {}, { ...limits, maxSteps: 3 });
    expect(r.steps.map((s) => s.status)).toEqual([
      'passed',
      'passed',
      'passed',
      'error',
      'skipped',
    ]);
    expect(r.steps[3]?.error).toBe('This run reached its limit of 3 steps.');
  });

  it('time budget stops the run', async () => {
    // Read when the budget is made, then once per step.
    const times = [1_000_000, 1_000_000, 1_121_000];
    const clock = { now: () => times.shift() ?? 1_121_000 };
    const budget = createRunBudget({ ...limits, maxSeconds: 120 }, clock);
    const ctx = createRunContext({ env: env() });
    const io = { emit: () => {}, signal: new AbortController().signal, budget, path: [], registry };
    const steps = [setVar('s1', 'v1', 'x'), setVar('s2', 'v2', 'x')];
    const { steps: out } = await runSequence(steps, ctx, io);
    expect(out.map((s) => s.status)).toEqual(['passed', 'error']);
    expect(out[1]?.error).toBe('This run reached its time limit of 2 minutes.');
  });

  it('a step never shows a secret it used', async () => {
    const r = await run([
      api('auth', '/echo', {
        request: {
          method: 'GET',
          url: '/echo',
          pathParams: {},
          query: {},
          headers: { Authorization: 'Bearer {{token}}', 'X-Trace': '{{token}}' },
        },
      }),
    ]);
    const text = JSON.stringify(r.steps);
    expect(text).not.toContain(SECRET);
    expect(r.steps[0]?.request?.headers.Authorization).toBe('[REDACTED]');
    expect(r.steps[0]?.response?.body).toContain('[REDACTED]');
  });

  it('a test without its endpoint still runs', async () => {
    const ctx = createRunContext({ env: env() });
    const io = {
      emit: () => {},
      signal: new AbortController().signal,
      budget: createRunBudget(limits),
      path: [],
      registry,
    };
    const step = await runInWorkspace(
      { workspaceId: WS, role: 'owner', actor: { kind: 'system', name: 't' } },
      () =>
        runTestCase(
          {
            apiId: crypto.randomUUID(),
            request: { method: 'GET', url: '/ok', pathParams: {}, query: {}, headers: {} },
            assertions: [{ type: 'status', op: 'equals', expected: 200 }],
          },
          ctx,
          io,
        ),
    );
    expect(step).toMatchObject({
      index: 0,
      stepId: null,
      type: 'request',
      name: 'GET /ok',
      status: 'passed',
      extracted: {},
    });
  });
});
