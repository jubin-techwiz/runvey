import type { RunStep } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../src/context/request-context.ts';
import { apiDefinitions, apiSources } from '../src/db/schema/index.ts';
import { type NewRunValues, RunRepository } from '../src/repositories/run-repository.ts';
import { HomeService } from '../src/services/home-service.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-27T02:00:00Z');

describe('home', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let userId: string;
  let ws: string;
  const inWs = <R>(fn: () => Promise<R>) =>
    runInWorkspace(
      { workspaceId: ws, role: 'owner', userId, actor: { kind: 'system', name: 't' } },
      fn,
    );

  // A finished top-level run.
  const run = (
    finishedAt: number,
    status: NewRunValues['status'],
    over: Partial<NewRunValues> = {},
    durationMs = 100,
  ) =>
    inWs(async () => {
      const repo = new RunRepository(t.db.db);
      const row = await repo.create({
        kind: 'test-case',
        refId: crypto.randomUUID(),
        refName: `Run ${status}`,
        runNumber: 1,
        status,
        environment: null,
        environmentSource: 'none',
        parentRunId: null,
        startedBy: null,
        ...over,
      });
      await repo.setStatus(row.id, { finishedAt: new Date(finishedAt), durationMs });
      return row.id;
    });
  const summary = (tz: number, now = NOW) =>
    inWs(() => new HomeService(t.db.db).summary(userId, tz, now));

  beforeEach(async () => {
    t = await makeAuthApp();
    const o = await setUpOwner(t);
    owner = o.agent;
    userId = o.user.id;
    ws = (await workspacesOf(owner)).personal.id;
  });
  afterEach(() => t.db.close());

  it("trend has every day in the caller's time zone", async () => {
    // 20:00 UTC on the 26th is 01:30 on the 27th in Kolkata (+330).
    await run(Date.parse('2026-12-26T20:00:00Z'), 'passed');
    await run(Date.parse('2026-12-26T21:00:00Z'), 'error');
    await run(Date.parse('2026-12-20T12:00:00Z'), 'failed', {}, 300);
    await run(Date.parse('2026-12-20T12:00:00Z'), 'cancelled', {}, 500);
    // Outside the 14 days.
    await run(NOW - 20 * DAY, 'passed');

    const india = await summary(330);
    expect(india.trend).toHaveLength(14);
    expect(india.trend[0]?.date).toBe('2026-12-14');
    expect(india.trend.at(-1)).toEqual({ date: '2026-12-27', passed: 1, failed: 1 });
    expect(india.trend.find((d) => d.date === '2026-12-20')).toEqual({
      date: '2026-12-20',
      passed: 0,
      failed: 1,
    });
    expect(india.totals).toEqual({
      runs: 4,
      passed: 1,
      failed: 2,
      passPercent: 25,
      avgDurationMs: 250,
    });

    const utc = await summary(0);
    expect(utc.trend.at(-1)).toEqual({ date: '2026-12-27', passed: 0, failed: 0 });
    expect(utc.trend.find((d) => d.date === '2026-12-26')).toEqual({
      date: '2026-12-26',
      passed: 1,
      failed: 1,
    });
    // Los Angeles (-480): it is still the 26th there.
    expect((await summary(-480)).trend.at(-1)?.date).toBe('2026-12-26');
  });

  it('previous period is null when history may be cut', async () => {
    await run(NOW - 2 * DAY, 'passed');
    await run(NOW - 20 * DAY, 'failed');
    expect((await summary(0)).previous).toBeNull();
    // History reaches back past the previous 14 days: the comparison can be trusted.
    await run(NOW - 30 * DAY, 'passed');
    expect((await summary(0)).previous).toEqual({
      runs: 1,
      passed: 0,
      failed: 1,
      passPercent: 0,
      avgDurationMs: 100,
    });
  });

  it('new failures are those since the last visit', async () => {
    const now = Date.now();
    const failed = await run(now - 2 * 3600_000, 'failed');
    await run(now - 3600_000, 'passed');
    const errored = await run(now - 1800_000, 'error');
    await run(now - 30 * 3600_000, 'failed');

    const first = await summary(0, now);
    expect(new Date(first.since).getTime()).toBe(now - DAY);
    expect(first.newFailures.map((r) => r.id)).toEqual([errored, failed]);
    expect(first.recent).toHaveLength(4);

    await owner.post('/api/home/seen').expect(200);
    const after = await summary(0, Date.now());
    expect(after.newFailures).toEqual([]);
    const later = await run(Date.now() + 1000, 'failed');
    expect((await summary(0, Date.now())).newFailures.map((r) => r.id)).toEqual([later]);
    const viaApi = (await owner.get('/api/home?tz=330').expect(200)).body;
    expect(viaApi.newFailures.map((r: { id: string }) => r.id)).toEqual([later]);
    await owner.get('/api/home?tz=900').expect(400);
  });

  it('checklist follows what exists', async () => {
    expect((await summary(0)).checklist).toEqual({
      hasApi: false,
      hasTest: false,
      hasRun: false,
      hasSchedule: false,
    });
    const sourceId = crypto.randomUUID();
    await t.db.db.insert(apiSources).values({
      id: sourceId,
      workspaceId: ws,
      name: 'Pets',
      type: 'openapi',
      origin: 'paste',
      specVersion: 'OpenAPI 3.1',
      rawHash: 'x',
    });
    await t.db.db.insert(apiDefinitions).values({
      id: crypto.randomUUID(),
      workspaceId: ws,
      sourceId,
      tag: 'pets',
      method: 'GET',
      path: '/pets',
      specFingerprint: 'GET:/pets',
    });
    expect((await summary(0)).checklist).toEqual({
      hasApi: true,
      hasTest: false,
      hasRun: false,
      hasSchedule: false,
    });
    await owner
      .post('/api/test-cases')
      .send({ name: 'Ping', request: { method: 'GET', url: '/ping' } })
      .expect(201);
    await run(NOW, 'passed');
    expect((await summary(0)).checklist).toEqual({
      hasApi: true,
      hasTest: true,
      hasRun: true,
      hasSchedule: false,
    });
  });

  it('schedule health: failing schedules first, at most 5, and the checklist notes one exists', async () => {
    const testId = (
      await owner
        .post('/api/test-cases')
        .send({ name: 'Ping', request: { method: 'GET', url: 'https://example.test/ok' } })
        .expect(201)
    ).body.id as string;
    const make = async (name: string, over: Record<string, unknown> = {}) =>
      (
        await owner
          .post('/api/schedules')
          .send({
            name,
            target: { kind: 'test-case', id: testId },
            cron: '0 9 * * *',
            timezone: 'UTC',
            ...over,
          })
          .expect(201)
      ).body.id as string;
    expect((await summary(0)).schedules).toEqual([]);
    const ok = await make('A passing one');
    const bad = await make('B failing one');
    const worse = await make('C failing more');
    for (const n of ['D', 'E', 'F']) await make(`${n} quiet`);
    await t.db.db.execute(
      sql`update schedules set consecutive_failures = 2, alert_state = 'failing', last_run_status = 'failed' where id = ${bad}`,
    );
    await t.db.db.execute(
      sql`update schedules set consecutive_failures = 5, alert_state = 'failing', last_run_status = 'error' where id = ${worse}`,
    );
    await t.db.db.execute(sql`update schedules set last_run_status = 'passed' where id = ${ok}`);

    const home = await summary(0);
    expect(home.checklist.hasSchedule).toBe(true);
    expect(home.schedules).toHaveLength(5);
    expect(home.schedules.slice(0, 2)).toEqual([
      expect.objectContaining({
        id: worse,
        name: 'C failing more',
        consecutiveFailures: 5,
        lastStatus: 'error',
        enabled: true,
      }),
      expect.objectContaining({ id: bad, consecutiveFailures: 2, lastStatus: 'failed' }),
    ]);
    expect(home.schedules[0]?.nextRunAt).toMatch(/T09:00:00.000Z$/);
  });

  it('slowest endpoints take the longest response per method and path', async () => {
    const step = (url: string, ms: number, over: Partial<RunStep> = {}): RunStep => ({
      index: 0,
      stepId: null,
      name: 'x',
      type: 'api',
      status: 'passed',
      disabled: false,
      durationMs: ms,
      request: { method: 'GET', url, headers: {} },
      response: {
        status: 200,
        statusText: 'OK',
        headers: {},
        body: '',
        bodyEncoding: 'text',
        sizeBytes: 0,
        truncated: false,
        durationMs: ms,
      },
      assertions: [],
      extracted: {},
      warnings: [],
      error: null,
      curl: null,
      poll: null,
      browser: null,
      children: [],
      ...over,
    });
    const id = await run(NOW - DAY, 'passed');
    const repo = new RunRepository(t.db.db);
    await inWs(async () => {
      await repo.putStep(id, 0, step('https://api.test/pets?page=1', 120));
      await repo.putStep(id, 1, step('https://api.test/pets', 400));
      // A polled step counts its whole poll.
      await repo.putStep(
        id,
        2,
        step('https://api.test/jobs/1', 5000, {
          poll: { outcome: 'met', attempts: 3, log: [] },
          response: { ...step('', 0).response, durationMs: 40 } as RunStep['response'],
        }),
      );
      // Steps inside a nested workflow count too.
      await repo.putStep(
        id,
        3,
        step('', 0, {
          type: 'workflow',
          request: null,
          response: null,
          children: [step('https://api.test/orders', 900, { type: 'api' })],
        }),
      );
    });
    expect((await summary(0)).slowestEndpoints).toEqual([
      { method: 'GET', path: '/jobs/{id}', maxMs: 5000 },
      { method: 'GET', path: '/orders', maxMs: 900 },
      { method: 'GET', path: '/pets', maxMs: 400 },
    ]);
  });

  it('slowest endpoints group by the endpoint, not the URL', async () => {
    const sourceId = crypto.randomUUID();
    const apiId = crypto.randomUUID();
    await t.db.db.insert(apiSources).values({
      id: sourceId,
      workspaceId: ws,
      name: 'Pets',
      type: 'openapi',
      origin: 'paste',
      specVersion: 'OpenAPI 3.1',
      rawHash: 'x',
    });
    await t.db.db.insert(apiDefinitions).values({
      id: apiId,
      workspaceId: ws,
      sourceId,
      tag: 'pets',
      method: 'GET',
      path: '/pets/{petId}',
      specFingerprint: 'GET:/pets/{petId}',
    });
    const step = (url: string, ms: number, apiId?: string): RunStep => ({
      index: 0,
      stepId: null,
      name: 'x',
      type: 'api',
      status: 'passed',
      disabled: false,
      durationMs: ms,
      ...(apiId ? { apiId } : {}),
      request: { method: 'GET', url, headers: {} },
      response: {
        status: 200,
        statusText: 'OK',
        headers: {},
        body: '',
        bodyEncoding: 'text',
        sizeBytes: 0,
        truncated: false,
        durationMs: ms,
      },
      assertions: [],
      extracted: {},
      warnings: [],
      error: null,
      curl: null,
      poll: null,
      browser: null,
      children: [],
    });
    const id = await run(NOW - DAY, 'passed');
    const repo = new RunRepository(t.db.db);
    await inWs(async () => {
      await repo.putStep(id, 0, step('https://api.test/pets/3', 300, apiId));
      await repo.putStep(id, 1, step('https://api.test/pets/9', 700, apiId));
      await repo.putStep(id, 2, step('https://api.test/orders/12/lines', 200));
      await repo.putStep(id, 3, step('https://api.test/orders/88/lines?x=1', 500));
      await repo.putStep(
        id,
        4,
        step('https://api.test/users/7f3c2a10-8f1e-4c47-9a3e-2b1d0c9e8f7a', 100),
      );
      await repo.putStep(id, 5, step('https://api.test/carts/{{cartId}}', 50));
      // An endpoint that was deleted since falls back to the URL rule.
      await repo.putStep(id, 6, step('https://api.test/gone/5', 20, crypto.randomUUID()));
    });
    expect((await summary(0)).slowestEndpoints).toEqual([
      { method: 'GET', path: '/pets/{petId}', maxMs: 700 },
      { method: 'GET', path: '/orders/{id}/lines', maxMs: 500 },
      { method: 'GET', path: '/users/{id}', maxMs: 100 },
      { method: 'GET', path: '/carts/{id}', maxMs: 50 },
      { method: 'GET', path: '/gone/{id}', maxMs: 20 },
    ]);
  });
});
