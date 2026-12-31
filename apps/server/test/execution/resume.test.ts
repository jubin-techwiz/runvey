import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESUME_REFUSED } from '../../src/execution/run-service.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

// Re-run from the failed step: a new run of the workflow's current definition that starts at the
// step that failed, with the values the earlier steps extracted in the failed run.

type Agent = ReturnType<typeof request.agent>;
type RunBody = {
  id: string;
  status: string;
  runNumber: number;
  steps: Array<{
    stepId: string;
    status: string;
    reused?: { runId: string; runNumber: number };
    request: { url: string; headers: Record<string, string> } | null;
  }>;
  resume: { available: boolean; stepIndex?: number; stepName?: string; reason?: string } | null;
  resumedFrom: { runId: string; runNumber: number; stepIndex: number } | null;
};
const WS = 'x-runvey-workspace';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TOKEN = `t-${randomBytes(16).toString('hex')}`;
const PET = `pet-${randomBytes(4).toString('hex')}`;

let base = '';
let created = 0;
const server = http.createServer((req, res) => {
  const url = req.url ?? '';
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'POST' && url === '/pets') {
    created += 1;
    return json(201, { id: `${PET}-${created}` });
  }
  if (url.startsWith('/pets/')) return json(404, { error: 'no such pet' });
  if (url === '/echo') return json(200, { auth: req.headers.authorization ?? null });
  return json(200, { ok: true });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('re-run from the failed step', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(() => {
    created = 0;
  });
  afterEach(() => t?.db.close());
  const setUp = async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  };
  const api = (id: string, req: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
    id,
    name: `Step ${id}`,
    type: 'api',
    request: req,
    ...more,
  });
  const createPet = () =>
    api(
      's1',
      { method: 'POST', url: `${base}/pets` },
      {
        extracts: [{ variable: 'petId', jsonPath: '$.id' }],
      },
    );
  // Expects 201, but the fixture answers 404: it fails until its assertion is fixed.
  const getPet = (expected = 201) =>
    api(
      's2',
      { method: 'GET', url: `${base}/pets/{{petId}}` },
      {
        assertions: [{ type: 'status', op: 'equals', expected }],
      },
    );
  const ping = (id: string) => api(id, { method: 'GET', url: `${base}/ok` });

  const workflow = async (steps: unknown[]) =>
    (await owner.post('/api/workflows').send({ name: 'Pets', steps }).expect(201)).body
      .id as string;
  const setSteps = (id: string, steps: unknown[]) =>
    owner.patch(`/api/workflows/${id}`).send({ steps }).expect(200);
  const finished = async (runId: string): Promise<RunBody> => {
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${runId}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error('the run did not finish');
  };
  const start = async (body: Record<string, unknown>) =>
    finished((await owner.post('/api/runs').send(body).expect(202)).body.runId);
  const failedRun = async (steps: unknown[], extra: Record<string, unknown> = {}) => {
    const id = await workflow(steps);
    const run = await start({ target: { kind: 'workflow', id }, ...extra });
    expect(run.status).toBe('failed');
    return { id, run };
  };
  const resume = (runId: string, body: Record<string, unknown> = {}) =>
    owner.post(`/api/runs/${runId}/resume`).send(body);
  const refused = async (runId: string, message: string) => {
    const res = await resume(runId).expect(409);
    expect(res.body.error.message).toBe(message);
  };

  it('a run resumed after fixing the failed step passes and reuses the earlier step', async () => {
    await setUp();
    const { id, run } = await failedRun([createPet(), getPet()]);
    await setSteps(id, [createPet(), getPet(404)]);
    const started = await resume(run.id).expect(202);
    const again = await finished(started.body.runId);
    expect(again.status).toBe('passed');
    expect(again.steps[0]).toMatchObject({
      stepId: 's1',
      status: 'skipped',
      reused: { runId: run.id, runNumber: run.runNumber },
    });
    expect(again.steps[1]).toMatchObject({ stepId: 's2', status: 'passed' });
    // The pet the failed run created, not a new one: step 1 didn't run again.
    expect(again.steps[1]?.request?.url).toBe(`${base}/pets/${PET}-1`);
    expect(created).toBe(1);
    expect(again.resumedFrom).toEqual({ runId: run.id, runNumber: run.runNumber, stepIndex: 1 });
  });

  // A step that fails but is set to continue on failure doesn't stop the run.
  const softFail = (id: string) =>
    api(
      id,
      { method: 'GET', url: `${base}/pets/missing` },
      { continueOnFailure: true, assertions: [{ type: 'status', op: 'equals', expected: 201 }] },
    );

  it('a step that failed but continued on failure does not block resuming after it', async () => {
    await setUp();
    const { id, run } = await failedRun([createPet(), softFail('s0'), getPet()]);
    expect(run.resume).toEqual({ available: true, stepIndex: 2, stepName: 'Step s2' });
    await setSteps(id, [createPet(), softFail('s0'), getPet(404)]);
    const again = await finished((await resume(run.id).expect(202)).body.runId);
    expect(again.status).toBe('passed');
    expect(again.steps[1]).toMatchObject({ stepId: 's0', status: 'skipped' });
  });

  it('a run that failed only on steps set to continue says why it has no step to resume', async () => {
    await setUp();
    const { run } = await failedRun([createPet(), softFail('s0')]);
    expect(run.resume).toEqual({ available: false, reason: RESUME_REFUSED.onlyContinued });
    await refused(run.id, RESUME_REFUSED.onlyContinued);
  });

  it("resume uses the step's new position when steps around it moved", async () => {
    await setUp();
    const { id, run } = await failedRun([ping('p'), createPet(), getPet()]);
    await setSteps(id, [createPet(), getPet(404), ping('p')]);
    const again = await finished((await resume(run.id).expect(202)).body.runId);
    expect(again.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['s1', 'skipped'],
      ['s2', 'passed'],
      ['p', 'passed'],
    ]);
    expect(again.resumedFrom?.stepIndex).toBe(1);
  });

  it('a secret extracted before the failure is masked in the resumed run', async () => {
    await setUp();
    const environmentId = (
      await owner
        .post('/api/environments')
        .send({
          name: 'Local',
          baseUrl: base,
          variables: [{ name: 'token', value: TOKEN, secret: true }],
        })
        .expect(201)
    ).body.id as string;
    const echo = api(
      's1',
      {
        method: 'GET',
        url: `${base}/echo`,
        headers: { Authorization: 'Bearer {{token}}' },
      },
      { extracts: [{ variable: 'echoed', jsonPath: '$.auth' }] },
    );
    const use = (expected: number) =>
      api(
        's2',
        { method: 'GET', url: `${base}/pets/x`, headers: { 'X-Echo': '{{echoed}}' } },
        {
          assertions: [{ type: 'status', op: 'equals', expected }],
        },
      );
    const { id, run } = await failedRun([echo, use(201)], { environmentId });
    await setSteps(id, [echo, use(404)]);
    const again = await finished((await resume(run.id).expect(202)).body.runId);
    expect(again.status).toBe('passed');
    expect(JSON.stringify(again)).not.toContain(TOKEN);
    const raw = (await t.db.db.execute(
      sql`select data::text as step from run_steps where run_id = ${again.id}`,
    )) as unknown as { rows: { step: string }[] };
    expect(raw.rows.map((r) => r.step).join('')).not.toContain(TOKEN);
  });

  it('only a failed workflow run can be resumed', async () => {
    await setUp();
    const id = await workflow([ping('p')]);
    const passed = await start({ target: { kind: 'workflow', id } });
    await refused(passed.id, 'Only a failed workflow run can be re-run from its failed step.');
  });

  it('a run that kept nothing cannot be resumed', async () => {
    await setUp();
    const { run } = await failedRun([createPet(), getPet()]);
    await t.db.db.execute(
      sql`update runs set resume_state = null, resume_step_id = null where id = ${run.id}`,
    );
    await refused(run.id, 'This run kept nothing to resume from. Re-run the whole workflow.');
    await t.db.db.execute(sql`update runs set resume_step_id = 'too-large' where id = ${run.id}`);
    await refused(
      run.id,
      'This run kept nothing to resume from. Re-run the whole workflow. Its values were larger than 1 MB.',
    );
  });

  it('a failed step that was removed cannot be resumed', async () => {
    await setUp();
    const { id, run } = await failedRun([createPet(), getPet()]);
    await setSteps(id, [createPet()]);
    await refused(
      run.id,
      'The failed step was removed from the workflow. Re-run the whole workflow.',
    );
  });

  it('a step that never ran, now before the failed one, refuses the resume', async () => {
    await setUp();
    const { id, run } = await failedRun([createPet(), getPet(), ping('later')]);
    await setSteps(id, [createPet(), ping('later'), getPet(404)]);
    await refused(run.id, 'Steps before step 3 changed since that run. Re-run the whole workflow.');
  });

  it('a step after a browser step cannot be resumed', async () => {
    await setUp();
    const { id, run } = await failedRun([ping('p'), getPet()]);
    const browser = {
      id: 'p',
      name: 'Sign in',
      type: 'browser',
      browser: { actions: [{ type: 'navigate', url: `${base}/ok` }] },
    };
    await setSteps(id, [browser, getPet(404)]);
    await refused(
      run.id,
      "Step 2 comes after a browser step, whose page and sign-in can't be restored. Re-run the whole workflow.",
    );
  });

  it("a run whose environment was deleted can't be resumed", async () => {
    await setUp();
    const environmentId = (
      await owner.post('/api/environments').send({ name: 'Gone', baseUrl: base }).expect(201)
    ).body.id as string;
    const { run } = await failedRun([createPet(), getPet()], { environmentId });
    await owner.delete(`/api/environments/${environmentId}`).expect(200);
    await refused(
      run.id,
      'The environment this run used was deleted. Re-run the whole workflow on another one.',
    );
  });

  it('resuming on a protected environment needs confirmProduction', async () => {
    await setUp();
    const environmentId = (
      await owner
        .post('/api/environments')
        .send({ name: 'Prod', baseUrl: base, protected: true })
        .expect(201)
    ).body.id as string;
    const { run } = await failedRun([createPet(), getPet()], {
      environmentId,
      confirmProduction: true,
    });
    const res = await resume(run.id).expect(409);
    expect(res.body.error.message).toBe(
      'This is a production environment. Confirm to send the request.',
    );
    await resume(run.id, { confirmProduction: true }).expect(202);
  });

  it('GET /runs/:id reports resume availability', async () => {
    await setUp();
    const { id, run } = await failedRun([createPet(), getPet()]);
    expect(run.resume).toEqual({ available: true, stepIndex: 1, stepName: 'Step s2' });
    expect(run.resumedFrom).toBeNull();
    await setSteps(id, [createPet()]);
    const after = (await owner.get(`/api/runs/${run.id}`).expect(200)).body as RunBody;
    expect(after.resume).toEqual({
      available: false,
      reason: 'The failed step was removed from the workflow. Re-run the whole workflow.',
    });
    const passed = await start({ target: { kind: 'workflow', id } });
    expect(passed.resume).toBeNull();
  });

  it('a viewer cannot resume', async () => {
    await setUp();
    const team = await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201);
    const wsId = team.body.id as string;
    const id = (
      await owner
        .post('/api/workflows')
        .set(WS, wsId)
        .send({ name: 'Pets', steps: [createPet(), getPet()] })
        .expect(201)
    ).body.id as string;
    const runId = (
      await owner
        .post('/api/runs')
        .set(WS, wsId)
        .send({ target: { kind: 'workflow', id } })
    ).body.runId as string;
    const viewer = (await invitePerson(t, owner, 'vic', { workspaceId: wsId, role: 'viewer' }))
      .agent;
    await viewer.post(`/api/runs/${runId}/resume`).set(WS, wsId).send({}).expect(403);
  });
});
