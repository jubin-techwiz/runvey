import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';
import { testKeyring } from '../support/keyring.ts';

// When a workflow run fails, the values its earlier steps extracted are kept, encrypted, so the
// run can be continued from the failed step (Task 6).

type Agent = ReturnType<typeof request.agent>;
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PET_ID = `pet-${randomBytes(6).toString('hex')}`;
const TOKEN = `t-${randomBytes(16).toString('hex')}`;
const BIG = Math.round(1.1 * 1024 * 1024);

let base = '';
const server = http.createServer((req, res) => {
  const url = req.url ?? '';
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'POST' && url === '/pets') return json(201, { id: PET_ID });
  if (url.startsWith('/pets/')) return json(404, { error: 'no such pet' });
  if (url === '/echo') return json(200, { auth: req.headers.authorization ?? null });
  if (url === '/big') return json(200, { blob: 'x'.repeat(BIG) });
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

type ResumeRow = {
  resume_state: string | null;
  resume_step_id: string | null;
  resume_step_index: number | null;
};

describe('the resume snapshot', () => {
  let t: AuthTestApp;
  let owner: Agent;
  afterEach(() => t?.db.close());
  const setUp = async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  };
  const api = (
    id: string,
    request: Record<string, unknown>,
    more: Record<string, unknown> = {},
  ) => ({
    id,
    name: `Step ${id}`,
    type: 'api',
    request,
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
  const getPet = () =>
    api(
      's2',
      { method: 'GET', url: `${base}/pets/{{petId}}` },
      {
        assertions: [{ type: 'status', op: 'equals', expected: 201 }],
      },
    );
  const workflow = async (steps: unknown[], variables: unknown[] = []) =>
    (await owner.post('/api/workflows').send({ name: 'Pets', steps, variables }).expect(201)).body
      .id as string;
  const run = async (body: Record<string, unknown>) => {
    const runId = (await owner.post('/api/runs').send(body).expect(202)).body.runId as string;
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${runId}`).expect(200);
      if (FINAL.has(res.body.status)) {
        return res.body as { id: string; status: string };
      }
      await sleep(25);
    }
    throw new Error('the run did not finish');
  };
  const resumeOf = async (runId: string): Promise<ResumeRow> => {
    const res = (await t.db.db.execute(
      sql`select resume_state, resume_step_id, resume_step_index from runs where id = ${runId}`,
    )) as unknown as { rows: ResumeRow[] };
    return res.rows[0] as ResumeRow;
  };
  const decrypt = (runId: string, state: string) =>
    JSON.parse(testKeyring.decrypt(state, `run:${runId}:resume`));

  it('a failed workflow run keeps what its earlier steps extracted, encrypted', async () => {
    await setUp();
    const id = await workflow([createPet(), getPet()]);
    const done = await run({ target: { kind: 'workflow', id } });
    expect(done.status).toBe('failed');
    const row = await resumeOf(done.id);
    expect(row.resume_step_index).toBe(1);
    expect(row.resume_step_id).toBe('s2');
    expect(row.resume_state).not.toBeNull();
    expect(row.resume_state).not.toContain(PET_ID);
    expect(decrypt(done.id, row.resume_state as string)).toEqual({
      runtime: {},
      extracted: { petId: PET_ID },
      secretNames: [],
    });
  });

  it('run-time variables are kept, workflow variables are not', async () => {
    await setUp();
    const id = await workflow([createPet(), getPet()], [{ name: 'region', value: 'eu' }]);
    const done = await run({ target: { kind: 'workflow', id }, variables: { tier: 'gold' } });
    const row = await resumeOf(done.id);
    expect(decrypt(done.id, row.resume_state as string)).toEqual({
      runtime: { tier: 'gold' },
      extracted: { petId: PET_ID },
      secretNames: [],
    });
  });

  it('a secret extracted before the failure stays secret', async () => {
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
    // The server echoes the token back, so the extracted value is a secret too.
    const echo = api(
      's1',
      {
        method: 'GET',
        url: `${base}/echo`,
        headers: { Authorization: 'Bearer {{token}}' },
      },
      { extracts: [{ variable: 'echoed', jsonPath: '$.auth' }] },
    );
    const id = await workflow([echo, getPet()]);
    const done = await run({ target: { kind: 'workflow', id }, environmentId });
    expect(done.status).toBe('failed');
    const row = await resumeOf(done.id);
    expect(row.resume_state).not.toContain(TOKEN);
    const state = decrypt(done.id, row.resume_state as string);
    expect(state.extracted.echoed).toBe(`Bearer ${TOKEN}`);
    expect(state.secretNames).toEqual(['echoed']);
  });

  it('a passed run and a test-case run keep nothing', async () => {
    await setUp();
    const passing = await workflow([createPet()]);
    const passed = await run({ target: { kind: 'workflow', id: passing } });
    expect(passed.status).toBe('passed');
    expect(await resumeOf(passed.id)).toEqual({
      resume_state: null,
      resume_step_id: null,
      resume_step_index: null,
    });
    const tc = (
      await owner
        .post('/api/test-cases')
        .send({
          name: 'Missing pet',
          request: { method: 'GET', url: `${base}/pets/x` },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        })
        .expect(201)
    ).body.id as string;
    const failed = await run({ target: { kind: 'test-case', id: tc } });
    expect(failed.status).toBe('failed');
    expect((await resumeOf(failed.id)).resume_state).toBeNull();
  });

  it("a nested workflow's failure is resumed at its top-level step", async () => {
    await setUp();
    const inner = await workflow([getPet()]);
    const outer = await workflow([
      createPet(),
      { id: 'nest', name: 'Inner', type: 'workflow', workflowId: inner },
      api('s3', { method: 'GET', url: `${base}/ok` }),
    ]);
    const done = await run({ target: { kind: 'workflow', id: outer } });
    expect(done.status).toBe('failed');
    const row = await resumeOf(done.id);
    expect(row.resume_step_id).toBe('nest');
    expect(row.resume_step_index).toBe(1);
    expect(decrypt(done.id, row.resume_state as string).extracted).toEqual({ petId: PET_ID });
  });

  it('a step that continues on failure is not where a resume starts', async () => {
    await setUp();
    const soft = { ...getPet(), id: 'soft', continueOnFailure: true };
    const id = await workflow([createPet(), soft, { ...getPet(), id: 'hard' }]);
    const done = await run({ target: { kind: 'workflow', id } });
    expect((await resumeOf(done.id)).resume_step_id).toBe('hard');
  });

  it('a snapshot over 1 MiB is not stored', async () => {
    await setUp();
    const big = api(
      's1',
      { method: 'GET', url: `${base}/big` },
      {
        extracts: [{ variable: 'blob', jsonPath: '$.blob' }],
      },
    );
    const id = await workflow([big, getPet()]);
    const done = await run({ target: { kind: 'workflow', id } });
    expect(done.status).toBe('failed');
    expect(await resumeOf(done.id)).toMatchObject({
      resume_state: null,
      resume_step_id: 'too-large',
    });
  });
});
