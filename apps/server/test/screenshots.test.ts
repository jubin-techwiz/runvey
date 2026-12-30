import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FsBlobStore } from '../src/blobs/fs-blob-store.ts';
import { BrowserPool } from '../src/browser/browser-pool.ts';
import { createNetGuard } from '../src/security/net-guard.ts';
import { startWebApp, type WebApp } from './fixtures/web-app.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

// Browser steps' screenshots: stored in the blob store, served per run, deleted with their run.

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const JPEG = Buffer.from([0xff, 0xd8]);

let web: WebApp;
let pool: BrowserPool;
beforeAll(async () => {
  web = await startWebApp();
  pool = new BrowserPool({
    guard: createNetGuard({
      blockPrivateNetworks: false,
      allowedPrivateHosts: [],
      maxResponseBytes: 10 * 1024 * 1024,
    }),
    sandbox: 'auto',
    logger: { info() {}, warn() {}, error() {} },
  });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});

describe('screenshots', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let dir: string;

  const setUp = async (
    env: Record<string, string> = {},
    limits: { perStep?: number; perRun?: number } = {},
  ) => {
    dir = mkdtempSync(join(tmpdir(), 'runvey-shots-'));
    t = await makeAuthApp(env, undefined, undefined, {
      browserPool: pool,
      blobs: new FsBlobStore(dir),
      screenshotLimits: limits,
    });
    owner = (await setUpOwner(t)).agent;
  };
  afterEach(async () => {
    await t?.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // Every file the blob store holds.
  const files = (): string[] => {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else out.push(e.name);
      }
    };
    walk(dir);
    return out;
  };

  let n = 0;
  const shooting = (count: number) => ({
    id: `s${++n}`,
    name: 'Shots',
    type: 'browser',
    browser: {
      actions: [
        { type: 'navigate', url: `${web.url}/login` },
        ...Array.from({ length: count }, (_, i) => ({ type: 'screenshot', name: `Shot ${i + 1}` })),
      ],
    },
  });
  const runOf = async (steps: unknown[], agent: Agent = owner, ws?: string) => {
    const flow = agent.post('/api/workflows').send({ name: `Flow ${++n}`, steps });
    if (ws) flow.set(WS, ws);
    const id = (await flow.expect(201)).body.id;
    const started = agent.post('/api/runs').send({ target: { kind: 'workflow', id } });
    if (ws) started.set(WS, ws);
    const runId = (await started.expect(202)).body.runId as string;
    for (let i = 0; i < 800; i++) {
      const get = agent.get(`/api/runs/${runId}`);
      if (ws) get.set(WS, ws);
      const res = await get.expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error(`run ${runId} did not finish`);
  };
  const binary = (req: request.Test) =>
    req.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

  it("a run's screenshots are served to members", async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const run = await runOf([shooting(2)], owner, team);
    expect(run.status).toBe('passed');
    expect(run.steps[0].browser.screenshots).toEqual([
      { n: 1, name: 'Shot 1', actionIndex: 1, kind: 'named' },
      { n: 2, name: 'Shot 2', actionIndex: 2, kind: 'named' },
    ]);
    const res = await binary(owner.get(`/api/runs/${run.id}/screenshots/2`).set(WS, team)).expect(
      200,
    );
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect((res.body as Buffer).subarray(0, 2)).toEqual(JPEG);

    // A viewer of the workspace sees them too.
    const viewer = await invitePerson(t, owner, 'vera', { workspaceId: team, role: 'viewer' });
    await binary(viewer.agent.get(`/api/runs/${run.id}/screenshots/1`).set(WS, team)).expect(200);
  });

  it("screenshots are scoped to the run's workspace", async () => {
    await setUp();
    const run = await runOf([shooting(1)]);
    await owner.get(`/api/runs/${run.id}/screenshots/1`).expect(200);
    // Past the count, zero, or not a number.
    await owner.get(`/api/runs/${run.id}/screenshots/2`).expect(404);
    await owner.get(`/api/runs/${run.id}/screenshots/0`).expect(404);
    await owner.get(`/api/runs/${run.id}/screenshots/x`).expect(404);

    // From another workspace the run doesn't exist.
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    await owner.get(`/api/runs/${run.id}/screenshots/1`).set(WS, team.body.id).expect(404);
    // A member of only the other workspace can't read it either.
    const outsider = await invitePerson(t, owner, 'otto', { workspaceId: team.body.id });
    const theirs = (await workspacesOf(outsider.agent)).list.find((w) => w.id === team.body.id);
    await outsider.agent
      .get(`/api/runs/${run.id}/screenshots/1`)
      .set(WS, theirs?.id ?? '')
      .expect(404);
  });

  it('deleting a run deletes its screenshots', async () => {
    await setUp();
    const run = await runOf([shooting(2)]);
    const kept = await runOf([shooting(1)]);
    expect(files()).toHaveLength(3);
    await owner.delete(`/api/runs/${run.id}`).expect(200);
    expect(files()).toEqual([`${kept.id}-1`]);
    await owner.get(`/api/runs/${run.id}/screenshots/1`).expect(404);
  });

  it('pruning old runs deletes their screenshots', async () => {
    await setUp({ RUNVEY_RUN_HISTORY_LIMIT: '50' });
    const first = await runOf([shooting(1)]);
    expect(files()).toEqual([`${first.id}-1`]);
    // 50 quick runs push the first one out of the history.
    const quick = (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Quick',
          steps: [
            {
              id: 'q',
              name: 'Set',
              type: 'transform',
              transform: { op: 'set-variable', variables: [{ name: 'a', value: '1' }] },
            },
          ],
        })
        .expect(201)
    ).body.id;
    for (let i = 0; i < 50; i++) {
      const runId = (
        await owner
          .post('/api/runs')
          .send({ target: { kind: 'workflow', id: quick } })
          .expect(202)
      ).body.runId;
      for (let j = 0; j < 200; j++) {
        if (FINAL.has((await owner.get(`/api/runs/${runId}`).expect(200)).body.status)) break;
        await sleep(5);
      }
    }
    for (let i = 0; i < 100 && files().length > 0; i++) await sleep(20);
    await owner.get(`/api/runs/${first.id}`).expect(404);
    expect(files()).toEqual([]);
  });

  it('screenshots past the per-run cap are skipped with a warning', async () => {
    await setUp({}, { perStep: 3, perRun: 4 });
    const run = await runOf([shooting(4), shooting(2)]);
    const [one, two] = run.steps;
    expect(one.browser.screenshots.map((s: { n: number }) => s.n)).toEqual([1, 2, 3]);
    expect(one.warnings).toContain(
      "This step reached its limit of 3 screenshots; later ones weren't taken.",
    );
    expect(two.browser.screenshots.map((s: { n: number }) => s.n)).toEqual([4]);
    expect(two.warnings).toContain(
      "This run reached its limit of 4 screenshots; later ones weren't taken.",
    );
    expect(files()).toHaveLength(4);
  });
});
