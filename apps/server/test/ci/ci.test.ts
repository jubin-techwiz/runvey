import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CI_KEEP_RUNS } from '../../src/ci/ci-service.ts';
import { recoverInterruptedRuns } from '../../src/execution/run-service.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The target: /check answers `answer`; /hold waits until release().
let base = '';
let answer = 200;
let release: () => void = () => {};
let held = new Promise<void>((r) => {
  release = r;
});
const target = http.createServer((req, res) => {
  if (req.url === '/hold') {
    held.then(() => res.writeHead(200).end('ok'));
    return;
  }
  res.writeHead(answer).end('ok');
});
beforeAll(async () => {
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
afterAll(async () => {
  target.closeAllConnections();
  await new Promise((r) => target.close(r));
});

describe('CI API', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let secret: string;

  const setUp = async (env: Record<string, string> = {}, opts = {}) => {
    t = await makeAuthApp({ RUNVEY_MAX_CONCURRENT_RUNS: '1', ...env }, undefined, undefined, opts);
    owner = (await setUpOwner(t)).agent;
    secret = await token();
  };
  const token = async (body: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/api-tokens')
        .send({ name: 'Pipeline', scope: 'run', ...body })
        .expect(201)
    ).body.secret as string;

  beforeEach(async () => {
    answer = 200;
    held = new Promise<void>((r) => {
      release = r;
    });
    await setUp();
  });
  afterEach(async () => {
    release();
    await settle();
    await t.db.close();
  });

  const ci = (method: 'get' | 'post' | 'delete', path: string, as = secret) =>
    request(t.app)[method](`/api/ci${path}`).set('Authorization', `Bearer ${as}`);
  const testCase = async (name = 'Ping', path = '/check', over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/test-cases')
        .send({
          name,
          request: { method: 'GET', url: `${base}${path}` },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
          ...over,
        })
        .expect(201)
    ).body.id as string;
  const environment = async (name: string, over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/environments')
        .send({ name, ...over })
        .expect(201)
    ).body.id as string;
  const submit = (body: Record<string, unknown>, as = secret) => ci('post', '/runs', as).send(body);
  async function settle() {
    for (let i = 0; i < 500; i++) {
      const res = await owner.get('/api/runs').query({ status: 'queued,running' });
      if (res.status !== 200 || res.body.total === 0) break;
      await sleep(10);
    }
  }
  const finished = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const res = await ci('get', `/runs/${id}`).expect(200);
      if (res.body.finished) return res.body;
      await sleep(10);
    }
    throw new Error('run never finished');
  };
  // Occupies the only run slot until release().
  const blockQueue = async () => {
    const id = await testCase('Hold', '/hold');
    await submit({ target: { id } }).expect(202);
  };

  it('lists targets and environments by id, kind and name only', async () => {
    const id = await testCase('Ping');
    const envId = await environment('Staging');
    const res = await ci('get', '/targets').expect(200);
    expect(res.body.targets).toEqual([{ kind: 'test-case', id, name: 'Ping' }]);
    expect(res.body.environments).toEqual([{ id: envId, name: 'Staging', protected: false }]);
  });

  it('resolves a target by id, or by name ignoring case and spaces', async () => {
    const id = await testCase('Smoke check');
    await submit({ target: { id } }).expect(202);
    const byName = await submit({ target: { name: '  SMOKE check ' } }).expect(202);
    expect(byName.body.target).toEqual({ kind: 'test-case', id, name: 'Smoke check' });
    await submit({ target: { kind: 'suite', name: 'Smoke check' } }).expect(400);
    const unknown = await submit({ target: { name: 'Nope' } }).expect(400);
    expect(unknown.body.error.message).toContain('Nope');
  });

  it('refuses an ambiguous name, naming the ids', async () => {
    const a = await testCase('Twin');
    const b = await testCase('twin');
    const res = await submit({ target: { name: 'Twin' } }).expect(400);
    expect(res.body.error.message).toContain(a);
    expect(res.body.error.message).toContain(b);
  });

  it('resolves environments the same way', async () => {
    const id = await testCase();
    const envId = await environment('Staging');
    const res = await submit({ target: { id }, environment: { name: 'staging' } }).expect(202);
    expect(res.body.environment).toEqual({ id: envId, name: 'Staging' });
    await submit({ target: { id }, environment: { name: 'Prod' } }).expect(400);
  });

  it('starts a run that passes, tagged with the token', async () => {
    const id = await testCase();
    const res = await submit({ target: { kind: 'test-case', id } }).expect(202);
    expect(res.headers.location).toBe(`/api/ci/runs/${res.body.id}`);
    expect(res.body).toMatchObject({ status: 'queued', finished: false });
    expect(res.body.junitUrl).toMatch(new RegExp(`/api/ci/runs/${res.body.id}/junit$`));
    const done = await finished(res.body.id);
    expect(done).toMatchObject({
      status: 'passed',
      finished: true,
      counts: { total: 1, passed: 1 },
    });
    const run = await owner.get(`/api/runs/${res.body.id}`).expect(200);
    expect(run.body.trigger).toMatchObject({ type: 'ci', name: 'Pipeline' });
    expect(run.body.startedBy).toBeNull();
  });

  it('answers JUnit only once the run is over', async () => {
    await blockQueue();
    const id = await testCase();
    const res = await submit({ target: { id } }).expect(202);
    await ci('get', `/runs/${res.body.id}/junit`).expect(409);
    release();
    await finished(res.body.id);
    const junit = await ci('get', `/runs/${res.body.id}/junit`).expect(200);
    expect(junit.headers['content-type']).toMatch(/application\/xml/);
    expect(junit.text).toContain('<testsuite');
  });

  it('?wait holds the answer for about that long while the run waits', async () => {
    await blockQueue();
    const id = await testCase();
    const res = await submit({ target: { id } }).expect(202);
    const started = Date.now();
    const polled = await ci('get', `/runs/${res.body.id}?wait=1`).expect(200);
    const took = Date.now() - started;
    expect(polled.body.status).toBe('queued');
    expect(took).toBeGreaterThanOrEqual(900);
    expect(took).toBeLessThan(3000);
    await ci('get', `/runs/${res.body.id}?wait=121`).expect(400);
  });

  it('?wait answers as soon as the run finishes', async () => {
    const id = await testCase();
    const res = await submit({ target: { id } }).expect(202);
    const polled = await ci('get', `/runs/${res.body.id}?wait=30`).expect(200);
    expect(polled.body.finished).toBe(true);
  });

  it('cancels a waiting run once; a finished one is 409', async () => {
    await blockQueue();
    const id = await testCase();
    const res = await submit({ target: { id } }).expect(202);
    const cancelled = await ci('delete', `/runs/${res.body.id}`).expect(200);
    expect(cancelled.body.status).toBe('cancelled');
    await ci('delete', `/runs/${res.body.id}`).expect(409);
  });

  it('holds at most 50 waiting CI runs per workspace', async () => {
    await blockQueue();
    const id = await testCase();
    for (let i = 0; i < 50; i++) await submit({ target: { id } }).expect(202);
    const full = await submit({ target: { id } }).expect(429);
    expect(full.body.error.code).toBe('QUEUE_FULL');
  });

  it('runs on a protected environment only with a token that allows production', async () => {
    const id = await testCase();
    await environment('Production', { protected: true });
    const refused = await submit({ target: { id }, environment: { name: 'Production' } }).expect(
      409,
    );
    expect(refused.body.error.message).toBe(
      'This is a production environment. Confirm to send the request.',
    );
    const prod = await token({ allowProduction: true });
    await submit({ target: { id }, environment: { name: 'Production' } }, prod).expect(202);
  });

  it("refuses a protected target's own environment too", async () => {
    const envId = await environment('Production', { protected: true });
    const id = await testCase('Ping', '/check', { environmentId: envId });
    await submit({ target: { id } }).expect(409);
  });

  it('a read token can list and read, not start or cancel', async () => {
    const reader = await token({ scope: 'read' });
    const id = await testCase();
    await ci('get', '/targets', reader).expect(200);
    await submit({ target: { id } }, reader).expect(403);
    const res = await submit({ target: { id } }).expect(202);
    await ci('get', `/runs/${res.body.id}`, reader).expect(200);
    await ci('delete', `/runs/${res.body.id}`, reader).expect(403);
  });

  it("never shows a run that CI didn't start", async () => {
    const id = await testCase();
    const manual = await owner
      .post('/api/runs')
      .send({ target: { kind: 'test-case', id } })
      .expect(202);
    await ci('get', `/runs/${manual.body.runId}`).expect(404);
  });

  it('after a restart, CI runs left waiting or running have a final answer', async () => {
    const { personal } = await workspacesOf(owner);
    const runId = crypto.randomUUID();
    await t.db.db.execute(sql`insert into runs (id, workspace_id, kind, ref_id, ref_name, run_number,
      status, environment_source, trigger, trigger_name)
      values (${runId}, ${personal.id}, 'test-case', 'tc', 'Ping', 1, 'queued', 'none', 'ci', 'Pipeline')`);
    await recoverInterruptedRuns(t.db.db);
    const res = await ci('get', `/runs/${runId}`).expect(200);
    expect(res.body).toMatchObject({ status: 'error', finished: true });
    expect(res.body.failure.message).toMatch(/restarted/i);
  });

  it(`keeps ${CI_KEEP_RUNS} CI runs per workspace (fewer here, to be quick)`, async () => {
    await t.db.close();
    await setUp({}, { ciRetention: { keepRuns: 3 } });
    const id = await testCase();
    for (let i = 0; i < 5; i++)
      await finished((await submit({ target: { id } }).expect(202)).body.id);
    await sleep(50);
    const runs = await owner.get('/api/runs').query({ trigger: 'ci' }).expect(200);
    expect(runs.body.total).toBe(3);
    expect(CI_KEEP_RUNS).toBe(200);
  });

  it('serves the pipeline script', async () => {
    const res = await request(t.app).get('/api/ci/runvey-ci.sh').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/x-shellscript/);
    expect(res.text.startsWith('#!/usr/bin/env bash')).toBe(true);
  });
});
