import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../src/context/request-context.ts';
import { recoverInterruptedRuns } from '../src/execution/run-service.ts';
import { RunRepository } from '../src/repositories/run-repository.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const SECRET = 'Sup3r-Secret-Token-77';
const BIG = 1024 * 1024 + 512 * 1024;

let base = '';
let slowClosed = false;
let release: () => void = () => {};
let held = new Promise<void>((r) => {
  release = r;
});
const server = http.createServer((req, res) => {
  const url = req.url ?? '';
  if (url === '/missing') return res.writeHead(404).end('nope');
  if (url === '/slow') {
    req.on('close', () => {
      slowClosed = true;
    });
    return; // never answers
  }
  if (url === '/hold') {
    held.then(() => res.writeHead(200).end('ok'));
    return;
  }
  // A body with a NUL byte and no Content-Type: Postgres text and jsonb can't hold U+0000.
  if (url === '/nul') return res.writeHead(200).end('a\u0000b');
  if (url === '/nul-json')
    return res.writeHead(200, { 'content-type': 'application/json' }).end('{"name":"a\\u0000b"}');
  if (url === '/big') {
    return res.writeHead(200, { 'content-type': 'text/plain' }).end(`${'x'.repeat(BIG)}END-MARK`);
  }
  res.writeHead(200, { 'content-type': 'application/json' }).end(
    JSON.stringify({
      url,
      auth: req.headers.authorization ?? null,
      trace: req.headers['x-trace'] ?? null,
    }),
  );
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);

describe('runs', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let ownerId: string;

  const setUp = async (env: Record<string, string> = {}) => {
    t = await makeAuthApp(env);
    const o = await setUpOwner(t);
    owner = o.agent;
    ownerId = o.user.id;
  };
  beforeEach(async () => {
    slowClosed = false;
    held = new Promise<void>((r) => {
      release = r;
    });
  });
  afterEach(async () => {
    release();
    await t?.db.close();
  });

  const environment = async (over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/environments')
        .send({
          name: `Env ${crypto.randomUUID().slice(0, 6)}`,
          baseUrl: base,
          variables: [{ name: 'token', value: SECRET, secret: true }],
          ...over,
        })
        .expect(201)
    ).body.id as string;
  const testCase = async (over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/test-cases')
        .send({ name: 'Ping', request: { method: 'GET', url: '/ok' }, ...over })
        .expect(201)
    ).body.id as string;
  const start = (body: Record<string, unknown>, agent: Agent = owner) =>
    agent.post('/api/runs').send(body);
  const startCase = async (id: string, extra: Record<string, unknown> = {}) =>
    (await start({ target: { kind: 'test-case', id }, ...extra }).expect(202)).body.runId as string;
  const finished = async (id: string) => {
    for (let i = 0; i < 400; i++) {
      const res = await owner.get(`/api/runs/${id}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(15);
    }
    throw new Error(`run ${id} did not finish`);
  };
  const statusOf = async (id: string) =>
    (await owner.get(`/api/runs/${id}`).expect(200)).body.status;

  it('a test case run passes and is stored', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await testCase({ name: 'Ping' });
    const runId = await startCase(id, { environmentId });
    const run = await finished(runId);
    expect(run).toMatchObject({
      kind: 'test-case',
      refId: id,
      refName: 'Ping',
      runNumber: 1,
      status: 'passed',
      environmentSource: 'explicit',
      counts: { total: 1, passed: 1, failed: 0, skipped: 0 },
      failure: null,
      startedBy: { id: ownerId },
    });
    expect(run.environment).toMatchObject({ id: environmentId, protected: false });
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0]).toMatchObject({ type: 'request', name: 'GET /ok', status: 'passed' });
    expect(run.startedAt).not.toBeNull();
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
    const again = await finished(await startCase(id, { environmentId }));
    expect(again.runNumber).toBe(2);
    const list = (await owner.get('/api/runs').expect(200)).body;
    expect(list.total).toBe(2);
    expect(list.runs[0].id).toBe(again.id);
  });

  it('a failing assertion fails the run and names the step', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await testCase({ request: { method: 'GET', url: '/missing' } });
    const run = await finished(await startCase(id, { environmentId }));
    expect(run.status).toBe('failed');
    expect(run.counts).toEqual({ total: 1, passed: 0, failed: 1, skipped: 0 });
    expect(run.failure).toEqual({
      stepIndex: 0,
      stepName: 'GET /missing',
      message: 'expected 200, got 404',
    });
  });

  it('a run never stores a secret it used', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await testCase({
      request: {
        method: 'GET',
        url: '/ok',
        headers: { Authorization: 'Bearer {{token}}', 'X-Trace': '{{token}}' },
      },
    });
    const runId = await startCase(id, { environmentId });
    const run = await finished(runId);
    expect(run.status).toBe('passed');
    const text = JSON.stringify(run);
    expect(text).not.toContain(SECRET);
    expect(run.steps[0].request.headers.Authorization).toBe('[REDACTED]');
    expect(run.steps[0].response.body).toContain('[REDACTED]');
    expect(run.steps[0].curl).toContain('[REDACTED]');
    expect(JSON.stringify((await owner.get('/api/runs').expect(200)).body)).not.toContain(SECRET);
  });

  it('a run never stores a short or plain-word secret it used', async () => {
    await setUp();
    const environmentId = await environment({
      variables: [{ name: 'apiKey', value: 'letmein', secret: true }],
    });
    const id = await testCase({ request: { method: 'GET', url: '/ok?api_key={{apiKey}}' } });
    const run = await finished(await startCase(id, { environmentId }));
    expect(run.status).toBe('passed');
    expect(JSON.stringify(run)).not.toContain('letmein');
    expect(run.steps[0].request.url).toContain('api_key=[REDACTED]');
  });

  it('production needs confirmation to run', async () => {
    await setUp();
    const environmentId = await environment({ protected: true });
    const id = await testCase();
    const refused = await start({ target: { kind: 'test-case', id }, environmentId }).expect(409);
    expect(refused.body.error.message).toBe(
      'This is a production environment. Confirm to send the request.',
    );
    expect((await owner.get('/api/runs').expect(200)).body.total).toBe(0);
    const runId = await startCase(id, { environmentId, confirmProduction: true });
    expect((await finished(runId)).environment.protected).toBe(true);
  });

  it('viewers cannot start runs', async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const id = (
      await owner
        .post('/api/test-cases')
        .set('x-runvey-workspace', team)
        .send({ name: 'Ping', request: { method: 'GET', url: `${base}/ok` } })
        .expect(201)
    ).body.id as string;
    const viewer = await invitePerson(t, owner, 'viewer1', { workspaceId: team, role: 'viewer' });
    await viewer.agent
      .post('/api/runs')
      .set('x-runvey-workspace', team)
      .send({ target: { kind: 'test-case', id } })
      .expect(403);
    await viewer.agent.get('/api/runs').set('x-runvey-workspace', team).expect(200);
  });

  it('a deleted override environment is 409', async () => {
    await setUp();
    const gone = await environment();
    const other = await environment();
    await owner.put('/api/preferences/environment').send({ environmentId: other }).expect(200);
    const id = await testCase({ environmentId: gone });
    await owner.delete(`/api/environments/${gone}`).expect(200);
    const res = await start({ target: { kind: 'test-case', id } }).expect(409);
    expect(res.body.error.message).toBe(
      "This test's environment was deleted. Choose another in its settings.",
    );
    expect((await owner.get('/api/runs').expect(200)).body.total).toBe(0);
  });

  it('environment precedence: explicit, item, selected, none', async () => {
    await setUp();
    const explicit = await environment();
    const item = await environment();
    const selected = await environment();
    const own = await testCase({ environmentId: item });
    const plain = await testCase();
    await owner.put('/api/preferences/environment').send({ environmentId: selected }).expect(200);

    const pick = async (id: string, extra: Record<string, unknown> = {}) => {
      const run = await finished(await startCase(id, extra));
      return [run.environment?.id ?? null, run.environmentSource];
    };
    expect(await pick(own, { environmentId: explicit })).toEqual([explicit, 'explicit']);
    expect(await pick(own)).toEqual([item, 'item']);
    expect(await pick(plain)).toEqual([selected, 'selected']);
    expect(await pick(own, { environmentId: null })).toEqual([null, 'explicit']);
    await owner.put('/api/preferences/environment').send({ environmentId: null }).expect(200);
    expect(await pick(plain, { variables: {} })).toEqual([null, 'none']);
    await start({ target: { kind: 'test-case', id: plain }, environmentId: 'nope' }).expect(404);
  });

  it('a suite runs members in order and every member runs', async () => {
    await setUp();
    const environmentId = await environment();
    const failing = await testCase({ name: 'Broken', request: { method: 'GET', url: '/missing' } });
    const doomed = await testCase({ name: 'Doomed' });
    const flow = (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Flow',
          steps: [
            {
              id: 's1',
              name: 'Ping',
              type: 'api',
              request: { method: 'GET', url: '/ok' },
              assertions: [{ type: 'status', op: 'equals', expected: 200 }],
            },
          ],
        })
        .expect(201)
    ).body.id as string;
    const suite = (
      await owner
        .post('/api/suites')
        .send({
          name: 'Nightly',
          members: [
            { kind: 'test-case', id: failing },
            { kind: 'test-case', id: doomed },
            { kind: 'workflow', id: flow },
          ],
        })
        .expect(201)
    ).body.id as string;
    await owner.delete(`/api/test-cases/${doomed}`).expect(200);

    const runId = (await start({ target: { kind: 'suite', id: suite }, environmentId }).expect(202))
      .body.runId as string;
    const run = await finished(runId);
    expect(run).toMatchObject({
      kind: 'suite',
      status: 'failed',
      counts: { total: 3, passed: 1, failed: 2, skipped: 0 },
      failure: { stepIndex: 0, stepName: 'Broken', message: 'expected 200, got 404' },
    });
    expect(
      run.children.map((c: { refName: string; status: string }) => [c.refName, c.status]),
    ).toEqual([
      ['Broken', 'failed'],
      ['Flow', 'passed'],
    ]);
    for (const child of run.children) {
      expect(child).toMatchObject({ parentRunId: runId, environmentSource: 'explicit' });
      expect(child.environment.id).toBe(environmentId);
    }
    // Member runs are listed with their test, not on their own.
    expect((await owner.get('/api/runs').expect(200)).body.total).toBe(1);
    const flowRuns = (await owner.get(`/api/runs?refId=${flow}`).expect(200)).body;
    expect(flowRuns.total).toBe(1);
  });

  it('cancel aborts the request', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await testCase({ request: { method: 'GET', url: '/slow' } });
    const runId = await startCase(id, { environmentId });
    for (let i = 0; i < 200 && (await statusOf(runId)) !== 'running'; i++) await sleep(10);
    await sleep(50);
    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    const run = await finished(runId);
    expect(run.status).toBe('cancelled');
    expect(run.steps[0]).toMatchObject({ status: 'error', error: 'Cancelled' });
    for (let i = 0; i < 50 && !slowClosed; i++) await sleep(10);
    expect(slowClosed).toBe(true);
    await owner.post(`/api/runs/${runId}/cancel`).expect(409);
  });

  it('runs interrupted by a restart are marked', async () => {
    await setUp();
    const ws = (await workspacesOf(owner)).personal.id;
    const repo = new RunRepository(t.db.db);
    const row = await runInWorkspace(
      { workspaceId: ws, role: 'owner', actor: { kind: 'system', name: 't' } },
      () =>
        repo.create({
          kind: 'test-case',
          refId: 'x',
          refName: 'Left running',
          runNumber: 1,
          status: 'running',
          environment: null,
          environmentSource: 'none',
          parentRunId: null,
          startedBy: null,
          startedAt: new Date(),
        }),
    );
    expect(await recoverInterruptedRuns(t.db.db)).toBe(1);
    const run = (await owner.get(`/api/runs/${row.id}`).expect(200)).body;
    expect(run.status).toBe('error');
    expect(run.failure.message).toBe('Runvey restarted during this run.');
  });

  it('a cancel that arrives as the run finishes keeps the result', async () => {
    await setUp();
    const ws = (await workspacesOf(owner)).personal.id;
    const repo = new RunRepository(t.db.db);
    const asOwner = {
      workspaceId: ws,
      role: 'owner' as const,
      actor: { kind: 'system', name: 't' } as const,
    };
    const row = await runInWorkspace(asOwner, () =>
      repo.create({
        kind: 'test-case',
        refId: 'x',
        refName: 'Just finished',
        runNumber: 1,
        status: 'running',
        environment: null,
        environmentSource: 'none',
        parentRunId: null,
        startedBy: null,
        startedAt: new Date(),
      }),
    );
    // The cancel reads the run while it is still running; it passes before the cancel writes.
    const original = RunRepository.prototype.find;
    RunRepository.prototype.find = async function (this: RunRepository, id: string) {
      const seen = await original.call(this, id);
      RunRepository.prototype.find = original;
      await original.call(this, id);
      await this.setStatus(id, { status: 'passed', finishedAt: new Date() });
      return seen;
    };
    try {
      await owner.post(`/api/runs/${row.id}/cancel`);
    } finally {
      RunRepository.prototype.find = original;
    }
    expect(await statusOf(row.id)).toBe('passed');
  });

  it('only N runs execute at once', async () => {
    await setUp({ RUNVEY_MAX_CONCURRENT_RUNS: '1' });
    const environmentId = await environment();
    const holding = await testCase({ request: { method: 'GET', url: '/hold' } });
    const quick = await testCase();
    const first = await startCase(holding, { environmentId });
    const second = await startCase(quick, { environmentId });
    for (let i = 0; i < 200 && (await statusOf(first)) !== 'running'; i++) await sleep(10);
    await sleep(100);
    expect(await statusOf(second)).toBe('queued');
    // A queued run can be cancelled before it starts.
    const third = await startCase(quick, { environmentId });
    await owner.post(`/api/runs/${third}/cancel`).expect(200);
    expect(await statusOf(third)).toBe('cancelled');
    release();
    expect((await finished(first)).status).toBe('passed');
    expect((await finished(second)).status).toBe('passed');
    expect((await owner.get(`/api/runs/${third}`).expect(200)).body.startedAt).toBeNull();
  });

  it('stored bodies are capped at 1 MiB and assertions see the whole body', async () => {
    await setUp();
    const environmentId = await environment();
    const id = await testCase({
      request: { method: 'GET', url: '/big' },
      assertions: [{ type: 'contains', expected: 'END-MARK' }],
    });
    const run = await finished(await startCase(id, { environmentId }));
    expect(run.status).toBe('passed');
    const res = run.steps[0].response;
    expect(res.truncated).toBe(true);
    expect(res.body.length).toBe(1024 * 1024);
    expect(res.sizeBytes).toBe(BIG + 'END-MARK'.length);
  });

  it('history keeps the newest N runs', async () => {
    await setUp({ RUNVEY_RUN_HISTORY_LIMIT: '50' });
    const environmentId = await environment();
    const id = await testCase();
    const ids: string[] = [];
    for (let i = 0; i < 52; i++)
      ids.push((await finished(await startCase(id, { environmentId }))).id);
    const list = (await owner.get('/api/runs?pageSize=100').expect(200)).body;
    expect(list.total).toBe(50);
    await owner.get(`/api/runs/${ids[0]}`).expect(404);
    await owner.get(`/api/runs/${ids[51]}`).expect(200);
  });

  const flowOf = async (urls: string[]) =>
    (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Steps',
          steps: urls.map((url, i) => ({
            id: `s${i}`,
            name: `step ${i + 1}`,
            type: 'api',
            request: { method: 'GET', url },
            assertions: [{ type: 'status', op: 'equals', expected: 200 }],
            extracts: url === '/nul-json' ? [{ variable: 'name', jsonPath: '$.name' }] : [],
          })),
        })
        .expect(201)
    ).body.id as string;

  it('a run stops storing bodies past its storage limit', async () => {
    await setUp({ RUNVEY_RUN_MAX_STORED_MB: '5' });
    const environmentId = await environment();
    const flow = await flowOf(Array.from({ length: 7 }, () => '/big'));
    const runId = (
      await start({ target: { kind: 'workflow', id: flow }, environmentId }).expect(202)
    ).body.runId as string;
    const run = await finished(runId);
    expect(run.status).toBe('passed');
    const kept = run.steps.filter((s: { response: { body: string } }) => s.response.body !== '');
    expect(kept.length).toBe(4);
    const later = run.steps[6];
    expect(later.response.body).toBe('');
    expect(later.response.sizeBytes).toBe(BIG + 'END-MARK'.length);
    expect(later.warnings).toContain(
      'This run reached its storage limit of 5 MB; later steps are stored without bodies.',
    );
    expect(run.steps[0].warnings).toEqual([]);
  });

  it('a response with a NUL byte is stored, and the run goes on', async () => {
    await setUp();
    const environmentId = await environment();
    const flow = await flowOf(['/nul', '/nul-json', '/ok']);
    const runId = (
      await start({ target: { kind: 'workflow', id: flow }, environmentId }).expect(202)
    ).body.runId as string;
    const run = await finished(runId);
    expect(run.status).toBe('passed');
    expect(run.steps).toHaveLength(3);
    expect(run.steps[0].response.body).toBe('a\ufffdb');
    expect(run.steps[1].extracted).toEqual({ name: 'a\ufffdb' });
  });

  it('a step that cannot be stored ends the run as an error, and the server keeps answering', async () => {
    await setUp();
    const environmentId = await environment();
    const flow = await flowOf(['/ok', '/ok']);
    const original = RunRepository.prototype.putStep;
    let calls = 0;
    RunRepository.prototype.putStep = function (this: RunRepository, ...args) {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error('database went away'));
      return original.apply(this, args);
    };
    try {
      const runId = (
        await start({ target: { kind: 'workflow', id: flow }, environmentId }).expect(202)
      ).body.runId as string;
      const run = await finished(runId);
      expect(run.status).toBe('error');
      expect(run.failure.message).toMatch(/Runvey could not finish this run/i);
    } finally {
      RunRepository.prototype.putStep = original;
    }
    await owner.get('/api/runs').expect(200);
  });

  it('a run can be deleted', async () => {
    await setUp();
    const environmentId = await environment();
    const runId = await startCase(await testCase(), { environmentId });
    await finished(runId);
    await owner.delete(`/api/runs/${runId}`).expect(200);
    await owner.get(`/api/runs/${runId}`).expect(404);
  });
});
