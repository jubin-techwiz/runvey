import type { RunStatus } from '@runvey/contracts';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../../src/context/request-context.ts';
import { retentionBudget, selectRunsToDrop } from '../../src/execution/retention.ts';
import type { RunService } from '../../src/execution/run-service.ts';
import type { Scheduler } from '../../src/execution/scheduler.ts';
import { RunRepository } from '../../src/repositories/run-repository.ts';
import { ScheduleEventRepository } from '../../src/repositories/schedule-repository.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from '../support/auth.ts';

const NOW = new Date('2026-12-31T12:00:00Z');
const DAY = 86_400_000;

// Newest first: run 0 finished an hour ago, each next one a day earlier.
const runs = (n: number, over: (i: number) => { status?: RunStatus; size?: number } = () => ({})) =>
  Array.from({ length: n }, (_, i) => {
    const at = new Date(NOW.getTime() - 3_600_000 - i * DAY);
    return {
      id: `r${i}`,
      status: over(i).status ?? ('passed' as RunStatus),
      createdAt: at,
      finishedAt: at,
      size: over(i).size ?? 1,
    };
  });
const rules = { keepRuns: 50, keepFailedDays: 30, budget: 1000 };

describe('selectRunsToDrop', () => {
  it('keeps the newest keepRuns runs', () => {
    expect(selectRunsToDrop(runs(60), rules, NOW)).toEqual(
      Array.from({ length: 10 }, (_, i) => `r${50 + i}`),
    );
  });

  it('keeps recent failures beyond them, at most keepRuns of them, and drops old ones', () => {
    const list = runs(60, (i) => ({ status: i >= 50 && i !== 52 ? 'failed' : 'passed' }));
    // r50, r51, r53… are failures; those newer than 30 days stay (none here: r50 is 50 days old).
    expect(selectRunsToDrop(list, rules, NOW)).toHaveLength(10);
    const recent = runs(10, (i) => ({ status: i >= 2 ? 'error' : 'passed' }));
    // keepRuns 2: r0, r1 stay, then at most 2 recent failures (r2, r3).
    expect(selectRunsToDrop(recent, { ...rules, keepRuns: 2 }, NOW)).toEqual([
      'r4',
      'r5',
      'r6',
      'r7',
      'r8',
      'r9',
    ]);
    const old = runs(3, (i) => ({ status: i === 2 ? 'failed' : 'passed' }));
    expect(selectRunsToDrop(old, { ...rules, keepRuns: 2, keepFailedDays: 1 }, NOW)).toEqual([
      'r2',
    ]);
  });

  it('keeps only what fits in the budget, and always the newest run', () => {
    const big = runs(30, () => ({ size: 20 }));
    const dropped = selectRunsToDrop(big, { ...rules, budget: 250 }, NOW);
    expect(30 - dropped.length).toBe(12);
    expect(dropped[0]).toBe('r12');
    const huge = runs(3, () => ({ size: 300 }));
    expect(selectRunsToDrop(huge, { ...rules, budget: 250 }, NOW)).toEqual(['r1', 'r2']);
  });

  it('never drops a queued or running run', () => {
    const list = runs(5, (i) => ({ status: i === 4 ? 'running' : i === 3 ? 'queued' : 'passed' }));
    expect(selectRunsToDrop(list, { ...rules, keepRuns: 1 }, NOW)).toEqual(['r1', 'r2']);
  });

  it('gives each origin a quarter of the run history, at least 25', () => {
    expect(retentionBudget(1000)).toBe(250);
    expect(retentionBudget(50)).toBe(25);
  });
});

describe('pruning an origin', () => {
  let t: AuthTestApp;
  let owner: ReturnType<typeof request.agent>;
  let workspaceId: string;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
    workspaceId = (await workspacesOf(owner)).personal.id;
  });
  afterEach(() => t.db.close());

  const inWs = <R>(fn: () => R) =>
    runInWorkspace({ workspaceId, role: 'owner', actor: { kind: 'system', name: 'test' } }, fn);
  const service = () => t.app.locals.runs as RunService;
  async function addRuns(n: number, trigger: 'manual' | 'schedule', refId: string | null) {
    const repo = new RunRepository(t.db.db);
    for (let i = 0; i < n; i++) {
      await inWs(() =>
        repo.create({
          kind: 'test-case',
          refId: 'case-1',
          refName: 'Ping',
          runNumber: i + 1,
          status: 'passed',
          environmentSource: 'none',
          finishedAt: new Date(),
          trigger,
          triggerRefId: refId,
          triggerName: refId,
        }),
      );
    }
  }
  const count = (trigger: string, refId?: string) =>
    inWs(async () => {
      const page = await new RunRepository(t.db.db).page({
        trigger: trigger as 'manual',
        ...(refId ? { triggerRefId: refId } : {}),
        page: 1,
        pageSize: 100,
        sort: 'when',
        order: 'desc',
      });
      return page.total;
    });

  it("touches only the schedule's own runs", async () => {
    await addRuns(5, 'schedule', 'sched-a');
    await addRuns(3, 'schedule', 'sched-b');
    await addRuns(3, 'manual', null);
    await inWs(() =>
      service().pruneOrigin('schedule', 'sched-a', { keepRuns: 2, keepFailedDays: 0 }),
    );
    expect(await count('schedule', 'sched-a')).toBe(2);
    expect(await count('schedule', 'sched-b')).toBe(3);
    expect(await count('manual')).toBe(3);
  });

  it('keeps the newest 20 skipped and missed entries, apart from the runs', async () => {
    await addRuns(3, 'schedule', 'sched-a');
    const sid = (
      await owner
        .post('/api/schedules')
        .send({
          name: 'Every minute',
          target: {
            kind: 'test-case',
            id: (
              await owner
                .post('/api/test-cases')
                .send({ name: 'Ping', request: { method: 'GET', url: 'https://example.test' } })
                .expect(201)
            ).body.id,
          },
          cron: '* * * * *',
          timezone: 'UTC',
        })
        .expect(201)
    ).body.id as string;
    const events = new ScheduleEventRepository(t.db.db);
    for (let i = 0; i < 25; i++) {
      await inWs(() =>
        events.add({
          scheduleId: sid,
          kind: 'skipped',
          at: new Date(NOW.getTime() + i * 60_000),
          reason: `#${i}`,
        }),
      );
    }
    const kept = await inWs(() => events.list(sid));
    expect(kept).toHaveLength(20);
    expect(kept[0]?.reason).toBe('#24');
    expect(kept.at(-1)?.reason).toBe('#5');
    expect(await count('schedule', 'sched-a')).toBe(3);
  });

  it("prunes a schedule's runs after each of its runs finishes", async () => {
    let now = new Date('2026-12-31T08:59:00Z');
    await t.db.close();
    t = await makeAuthApp({}, undefined, undefined, { clock: () => now });
    owner = (await setUpOwner(t)).agent;
    workspaceId = (await workspacesOf(owner)).personal.id;
    const scheduler = t.app.locals.scheduler as Scheduler;
    const caseId = (
      await owner
        .post('/api/test-cases')
        .send({ name: 'Ping', request: { method: 'GET', url: 'http://127.0.0.1:9/never' } })
        .expect(201)
    ).body.id as string;
    const sid = (
      await owner
        .post('/api/schedules')
        .send({
          name: 'Keep one',
          target: { kind: 'test-case', id: caseId },
          cron: '*/5 * * * *',
          timezone: 'UTC',
          retention: { keepRuns: 1, keepFailedDays: 0 },
        })
        .expect(201)
    ).body.id as string;
    for (const time of ['09:00:02', '09:05:02', '09:10:02']) {
      now = new Date(`2026-12-31T${time}Z`);
      await scheduler.tick();
      for (let i = 0; i < 300 && (await count('schedule', sid)) > 0; i++) {
        const active = await owner.get('/api/runs').query({ status: 'queued,running' });
        if (active.body.total === 0) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await scheduler.idle();
    }
    expect(await count('schedule', sid)).toBe(1);
  });
});
