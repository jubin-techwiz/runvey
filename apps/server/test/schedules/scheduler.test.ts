import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { RunService } from '../../src/execution/run-service.ts';
import { Scheduler } from '../../src/execution/scheduler.ts';
import { RunRepository, type RunRow } from '../../src/repositories/run-repository.ts';
import type { ScheduleRow } from '../../src/repositories/schedule-repository.ts';
import { nextRunAfter } from '../../src/util/cron.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The target: /check answers `answer`; /hold waits until release().
let base = '';
let answer = 200;
let release: () => void = () => {};
let held = new Promise<void>((r) => {
  release = r;
});
let hits = 0;
const server = http.createServer((req, res) => {
  hits += 1;
  if (req.url === '/hold') {
    held.then(() => res.writeHead(200).end('ok'));
    return;
  }
  res.writeHead(answer).end('ok');
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('scheduler', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let ownerId: string;
  let now: Date;
  let finished: Array<{ schedule: ScheduleRow; run: RunRow; failuresBefore: number }>;
  let scheduler: Scheduler;
  const at = (iso: string) => {
    now = new Date(iso);
  };

  beforeEach(async () => {
    answer = 200;
    hits = 0;
    held = new Promise<void>((r) => {
      release = r;
    });
    finished = [];
    at('2026-12-31T08:59:00Z');
    t = await makeAuthApp({}, undefined, undefined, {
      clock: () => now,
      onScheduledRunFinished: (schedule, run, failuresBefore) => {
        finished.push({ schedule, run, failuresBefore });
      },
    });
    const o = await setUpOwner(t);
    owner = o.agent;
    ownerId = o.user.id;
    scheduler = t.app.locals.scheduler as Scheduler;
  });
  afterEach(async () => {
    scheduler.stop();
    release();
    await settle();
    await t.db.close();
  });

  const as = (req: request.Test, ws?: string) => (ws ? req.set(WS, ws) : req);
  const testCase = async (path = '/check', ws?: string) =>
    (
      await as(owner.post('/api/test-cases'), ws)
        .send({
          name: 'Ping',
          request: { method: 'GET', url: `${base}${path}` },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        })
        .expect(201)
    ).body.id as string;
  const schedule = async (over: Record<string, unknown> = {}, path = '/check', ws?: string) => {
    const id = await testCase(path, ws);
    const res = await as(owner.post('/api/schedules'), ws)
      .send({
        name: 'Nightly smoke',
        target: { kind: 'test-case', id },
        cron: '*/5 * * * *',
        timezone: 'UTC',
        ...over,
      })
      .expect(201);
    return { id: res.body.id as string, targetId: id };
  };
  const get = async (id: string, ws?: string) =>
    (await as(owner.get(`/api/schedules/${id}`), ws).expect(200)).body;
  const runsOf = async (id: string, ws?: string) =>
    (
      await as(owner.get('/api/runs'), ws)
        .query({ trigger: 'schedule', triggerRefId: id })
        .expect(200)
    ).body.runs as Array<{
      id: string;
      status: string;
      trigger: unknown;
      failure: { message: string } | null;
      startedBy: { id: string } | null;
    }>;
  const events = async (id: string, ws?: string) =>
    (await as(owner.get(`/api/schedules/${id}/events`), ws).expect(200)).body.events as Array<{
      kind: string;
      reason: string;
      at: string;
    }>;
  // Every run over and every finished run handled.
  async function settle() {
    for (let i = 0; i < 300; i++) {
      const res = await owner.get('/api/runs').query({ status: 'queued,running' });
      if (res.status !== 200 || res.body.total === 0) break;
      await sleep(10);
    }
    await scheduler?.idle();
  }
  // Until the held target has the request.
  async function untilHit(n = 1) {
    for (let i = 0; i < 300 && hits < n; i++) await sleep(10);
  }

  it('does nothing before a schedule is due', async () => {
    const s = await schedule();
    at('2026-12-31T08:59:59Z');
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(0);
  });

  it('runs a due schedule once, tagged with the schedule, and plans the next from now', async () => {
    const s = await schedule();
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    await scheduler.tick();
    await settle();
    const runs = await runsOf(s.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: 'passed',
      trigger: { type: 'schedule', refId: s.id, name: 'Nightly smoke' },
      startedBy: null,
    });
    const after = await get(s.id);
    expect(after.nextRunAt).toBe(nextRunAfter('*/5 * * * *', 'UTC', now)?.toISOString());
    expect(after.lastRun).toMatchObject({ runId: runs[0]?.id, status: 'passed' });
  });

  it('saves the next run before the run starts', async () => {
    const s = await schedule({}, '/hold');
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    await untilHit();
    expect((await get(s.id)).nextRunAt).toBe('2026-12-31T09:05:00.000Z');
    release();
  });

  it('never fires a disabled schedule', async () => {
    const s = await schedule({ enabled: false });
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    at('2026-12-31T09:05:03Z');
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(0);
  });

  it('counts failures in a row and resets on a pass', async () => {
    const s = await schedule();
    answer = 500;
    for (const time of ['09:00:03', '09:05:03']) {
      at(`2026-12-31T${time}Z`);
      await scheduler.tick();
      await settle();
    }
    expect((await get(s.id)).consecutiveFailures).toBe(2);
    answer = 200;
    at('2026-12-31T09:10:03Z');
    await scheduler.tick();
    await settle();
    expect((await get(s.id)).consecutiveFailures).toBe(0);
    expect(finished.map((f) => [f.run.status, f.failuresBefore])).toEqual([
      ['failed', 0],
      ['failed', 1],
      ['passed', 2],
    ]);
  });

  it('skips a due run while the previous one is still going', async () => {
    const s = await schedule({}, '/hold');
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    await untilHit();
    at('2026-12-31T09:05:01Z');
    await scheduler.tick();
    release();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(1);
    expect(await events(s.id)).toEqual([
      expect.objectContaining({
        kind: 'skipped',
        reason: 'Skipped: the previous run was still going.',
        at: '2026-12-31T09:05:00.000Z',
      }),
    ]);
  });

  it('queues one due run behind a busy one, and skips a third', async () => {
    const s = await schedule({ overlap: 'queue' }, '/hold');
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    await untilHit();
    at('2026-12-31T09:05:01Z');
    await scheduler.tick();
    at('2026-12-31T09:10:01Z');
    await scheduler.tick();
    await scheduler.tick();
    // Never two at once, though the queue has spare slots.
    expect((await runsOf(s.id)).length).toBe(1);
    expect((await events(s.id)).map((e) => e.reason)).toEqual([
      'Skipped: a run is already waiting for the previous one to finish.',
    ]);
    release();
    await settle();
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(2);
  });

  it('records a missed run and runs nothing when catch-up is skip', async () => {
    const s = await schedule();
    at('2026-12-31T09:10:30Z');
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(0);
    expect(await events(s.id)).toEqual([
      expect.objectContaining({
        kind: 'missed',
        reason: "Missed: Runvey wasn't running at 09:00.",
      }),
    ]);
    expect((await get(s.id)).nextRunAt).toBe('2026-12-31T09:15:00.000Z');
  });

  it('runs a missed schedule once when catch-up is run-once', async () => {
    const s = await schedule({ catchUp: 'run-once' });
    at('2026-12-31T09:31:00Z');
    await scheduler.tick();
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(1);
    expect(await events(s.id)).toHaveLength(0);
  });

  it('runs normally 30 s late, within the grace period', async () => {
    const s = await schedule();
    at('2026-12-31T09:00:30Z');
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(1);
    expect(await events(s.id)).toHaveLength(0);
  });

  it('Run now works on a paused schedule, is refused while busy, and 404s for none', async () => {
    const s = await schedule({ enabled: false }, '/hold');
    await owner.post(`/api/schedules/${s.id}/run`).expect(202);
    await untilHit();
    const busy = await owner.post(`/api/schedules/${s.id}/run`).expect(409);
    expect(busy.body.error.message).toBe('This schedule is running now. Wait for it to finish.');
    const refused = await owner.delete(`/api/schedules/${s.id}`).expect(409);
    expect(refused.body.error.message).toBe('This schedule is running now. Wait for it to finish.');
    release();
    await settle();
    const [run] = await runsOf(s.id);
    expect(run).toMatchObject({
      trigger: { type: 'schedule', refId: s.id },
      startedBy: { id: ownerId },
    });
    // Someone is watching: Run now doesn't move the failure count.
    expect((await get(s.id)).consecutiveFailures).toBe(0);
    await owner.post('/api/schedules/nope/run').expect(404);
  });

  it('on start, marks runs a stopped server left as interrupted and plans missing next runs', async () => {
    const s = await schedule();
    const { personal } = await workspacesOf(owner);
    await runInWorkspace(
      { workspaceId: personal.id, role: 'owner', actor: { kind: 'system', name: 'test' } },
      () =>
        new RunRepository(t.db.db).create({
          kind: 'test-case',
          refId: s.targetId,
          refName: 'Ping',
          runNumber: 1,
          status: 'running',
          environmentSource: 'none',
          trigger: 'schedule',
          triggerRefId: s.id,
          triggerName: 'Nightly smoke',
        }),
    );
    await t.db.db.execute(sql`update schedules set next_run_at = null`);
    await scheduler.start();
    scheduler.stop();
    expect((await events(s.id)).map((e) => e.kind)).toEqual(['interrupted']);
    expect((await get(s.id)).nextRunAt).toBe('2026-12-31T09:00:00.000Z');
  });

  it('lets an edit that lands mid-tick win', async () => {
    const s = await schedule();
    const racing = new Scheduler({
      db: t.db.db,
      runs: t.app.locals.runs as RunService,
      now: () => now,
      tickSeconds: 5,
      missedAfterSeconds: 60,
      afterDueRead: async () => {
        await owner.patch(`/api/schedules/${s.id}`).send({ cron: '0 12 * * *' }).expect(200);
      },
    });
    at('2026-12-31T09:00:03Z');
    await racing.tick();
    await settle();
    expect(await runsOf(s.id)).toHaveLength(0);
    expect((await get(s.id)).nextRunAt).toBe('2026-12-31T12:00:00.000Z');
  });

  it('a deleted target or environment gives an error run with the reason', async () => {
    const gone = await schedule();
    await owner.delete(`/api/test-cases/${gone.targetId}`).expect(200);
    const envId = (
      await owner.post('/api/environments').send({ name: 'Staging', baseUrl: base }).expect(201)
    ).body.id as string;
    const noEnv = await schedule({ name: 'On staging', environmentId: envId });
    await owner.delete(`/api/environments/${envId}`).expect(200);
    at('2026-12-31T09:00:03Z');
    await scheduler.tick();
    await settle();
    const [a] = await runsOf(gone.id);
    expect(a).toMatchObject({ status: 'error' });
    expect(a?.failure?.message).toMatch(/deleted/);
    const [b] = await runsOf(noEnv.id);
    expect(b).toMatchObject({ status: 'error' });
    expect(b?.failure?.message).toMatch(/environment/);
    expect(hits).toBe(0);
    expect((await get(gone.id)).consecutiveFailures).toBe(1);
  });

  it("doesn't fire in an archived workspace, and resumes with no burst after restoring", async () => {
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body
      .id as string;
    const s = await schedule({}, '/check', team);
    await owner.post(`/api/workspaces/${team}/archive`).expect(200);
    for (const time of ['09:00:03', '09:05:03', '09:10:03']) {
      at(`2026-12-31T${time}Z`);
      await scheduler.tick();
    }
    await settle();
    expect(await runsOf(s.id, team)).toHaveLength(0);
    await owner.post(`/api/workspaces/${team}/restore`).expect(200);
    at('2026-12-31T09:15:02Z');
    await scheduler.tick();
    await scheduler.tick();
    await settle();
    expect(await runsOf(s.id, team)).toHaveLength(1);
    expect(await events(s.id, team)).toHaveLength(0);
  });

  it('fires once with two schedulers on one database at the same instant', async () => {
    const s = await schedule();
    const other = new Scheduler({
      db: t.db.db,
      runs: t.app.locals.runs as RunService,
      now: () => now,
      tickSeconds: 5,
      missedAfterSeconds: 60,
    });
    at('2026-12-31T09:00:03Z');
    await Promise.all([scheduler.tick(), other.tick(), scheduler.tick(), other.tick()]);
    await settle();
    expect(await runsOf(s.id)).toHaveLength(1);
    expect(hits).toBe(1);
  });
});
