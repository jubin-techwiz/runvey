import type { RunAlert, RunListQuery, RunStatus } from '@runvey/contracts';
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { currentContext } from '../context/request-context.ts';
import { type Db, rowsOf } from '../db/client.ts';
import {
  aiResults,
  apiDefinitions,
  runCounters,
  runSteps,
  runs,
  users,
} from '../db/schema/index.ts';
import { likeContains, withoutNul } from '../util/text.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

type RunTableRow = typeof runs.$inferSelect;
export type RunRow = RunTableRow & { startedByName: string | null };
export type NewRunValues = Omit<typeof runs.$inferInsert, 'id' | 'workspaceId' | 'createdAt'>;
export type RunPatch = Partial<
  Pick<
    RunTableRow,
    | 'status'
    | 'startedAt'
    | 'finishedAt'
    | 'durationMs'
    | 'counts'
    | 'failure'
    | 'resumeState'
    | 'resumeStepId'
    | 'resumeStepIndex'
  >
>;
export type RunWithSteps = RunRow & { steps: unknown[]; children: RunRow[] };

export type DayTotals = {
  day: string;
  runs: number;
  passed: number;
  failed: number;
  totalMs: number;
};
// An API step's method and URL, and its endpoint's path when it was made from one that still exists.
export type SlowStep = { method: string; url: string; endpointPath: string | null; maxMs: number };

const FINISHED = sql.raw(`('passed', 'failed', 'error', 'cancelled')`);

export const INTERRUPTED_MESSAGE = 'Runvey restarted during this run.';

const columns = {
  run: runs,
  startedByName: users.displayName,
};

export type DeletedRun = { id: string; screenshotCount: number };

// Runs and their steps in the current workspace. Steps arrive already masked.
export class RunRepository extends WorkspaceRepository<typeof runs> {
  constructor(db: Db) {
    super(db, runs);
  }

  private select() {
    return this.db.select(columns).from(runs).leftJoin(users, eq(users.id, runs.startedBy));
  }

  private static flat(r: { run: RunTableRow; startedByName: string | null }): RunRow {
    return { ...r.run, startedByName: r.startedByName };
  }

  async create(values: NewRunValues): Promise<RunRow> {
    const row = await this.insert({ id: crypto.randomUUID(), ...values });
    return (await this.find(row.id)) as RunRow;
  }

  // The next number for this test: 1, 2, 3… per workspace, never reused after pruning.
  async nextRunNumber(refId: string): Promise<number> {
    const rows = await this.db
      .insert(runCounters)
      .values({ workspaceId: this.workspaceId(), refId, last: 1 })
      .onConflictDoUpdate({
        target: [runCounters.workspaceId, runCounters.refId],
        set: { last: sql`${runCounters.last} + 1` },
      })
      .returning({ last: runCounters.last });
    return rows[0]?.last as number;
  }

  async setStatus(id: string, patch: RunPatch): Promise<RunRow | undefined> {
    const row = await this.update(
      id,
      patch.failure ? { ...patch, failure: withoutNul(patch.failure) } : patch,
    );
    return row ? this.find(id) : undefined;
  }

  // Adds the alerts a run caused (a run pruned meanwhile is simply not found).
  async appendAlerts(id: string, alerts: RunAlert[]): Promise<void> {
    if (alerts.length === 0) return;
    await this.db
      .update(runs)
      .set({
        alerts: sql`coalesce(${runs.alerts}, '[]'::jsonb) || ${JSON.stringify(alerts)}::jsonb`,
      })
      .where(this.scope(eq(runs.id, id)));
  }

  // Ends a run only while it is still queued or running: one that finished in the meantime
  // keeps its result (a cancel that arrives as the run passes changes nothing).
  async endIfActive(id: string, patch: RunPatch): Promise<RunRow | undefined> {
    const row = await this.update(id, patch, inArray(runs.status, ['queued', 'running']));
    return row ? this.find(id) : undefined;
  }

  // Writes (or replaces) one step of a run in this workspace; a run elsewhere is ignored.
  async putStep(runId: string, index: number, data: unknown): Promise<void> {
    const ws = this.workspaceId();
    await this.db.execute(
      sql`insert into ${runSteps} (run_id, workspace_id, index, data)
          select ${runId}, ${ws}, ${index}, ${JSON.stringify(withoutNul(data))}::jsonb
          where exists (select 1 from ${runs} where id = ${runId} and workspace_id = ${ws})
          on conflict (run_id, index) do update set data = excluded.data`,
    );
  }

  async find(id: string): Promise<RunRow | undefined> {
    const rows = await this.select()
      .where(this.scope(eq(runs.id, id)))
      .limit(1);
    return rows[0] ? RunRepository.flat(rows[0]) : undefined;
  }

  // The latest passed top-level run of the same test or workflow, started before `before`.
  async previousPassing(refId: string, before: Date): Promise<RunWithSteps | undefined> {
    const [row] = await this.db
      .select({ id: runs.id })
      .from(runs)
      .where(
        this.scope(
          eq(runs.refId, refId),
          eq(runs.status, 'passed'),
          isNull(runs.parentRunId),
          sql`${runs.createdAt} < ${before}`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(1);
    return row ? this.get(row.id) : undefined;
  }

  // The newest finished top-level run of a test or workflow.
  async latestFor(refId: string): Promise<RunWithSteps | undefined> {
    const [row] = await this.db
      .select({ id: runs.id })
      .from(runs)
      .where(
        this.scope(
          eq(runs.refId, refId),
          isNull(runs.parentRunId),
          sql`${runs.status} in ${FINISHED}`,
        ),
      )
      .orderBy(desc(runs.createdAt))
      .limit(1);
    return row ? this.get(row.id) : undefined;
  }

  // AI results about runs go with the runs (spec M4b §5.7).
  private async dropAiResults(deleted: DeletedRun[]): Promise<DeletedRun[]> {
    if (deleted.length === 0) return deleted;
    await this.db.delete(aiResults).where(
      and(
        eq(aiResults.workspaceId, this.workspaceId()),
        eq(aiResults.subjectKind, 'run'),
        inArray(
          aiResults.subjectId,
          deleted.map((d) => d.id),
        ),
      ),
    );
    return deleted;
  }

  async get(id: string): Promise<RunWithSteps | undefined> {
    const run = await this.find(id);
    if (!run) return undefined;
    const steps = await this.db
      .select({ data: runSteps.data })
      .from(runSteps)
      .where(and(eq(runSteps.workspaceId, this.workspaceId()), eq(runSteps.runId, id)))
      .orderBy(asc(runSteps.index));
    const children = await this.select()
      .where(this.scope(eq(runs.parentRunId, id)))
      .orderBy(asc(runs.createdAt), asc(runs.id));
    return { ...run, steps: steps.map((s) => s.data), children: children.map(RunRepository.flat) };
  }

  async page(query: RunListQuery): Promise<{ rows: RunRow[]; total: number }> {
    const conditions: (SQL | undefined)[] = [
      // A suite's member runs show under their suite, or when one test's runs are asked for.
      query.refId ? eq(runs.refId, query.refId) : isNull(runs.parentRunId),
      query.kind ? eq(runs.kind, query.kind) : undefined,
      query.status?.length ? inArray(runs.status, query.status) : undefined,
      query.environmentId ? sql`${runs.environment}->>'id' = ${query.environmentId}` : undefined,
      query.trigger ? eq(runs.trigger, query.trigger) : undefined,
      query.triggerRefId ? eq(runs.triggerRefId, query.triggerRefId) : undefined,
    ];
    if (query.q) {
      const like = likeContains(query.q);
      conditions.push(
        sql`(${runs.refName} ilike ${like} or ${runs.environment}->>'name' ilike ${like}
          or ${runs.failure}->>'message' ilike ${like} or ${runs.id} like ${`${query.q.replace(/[\\%_]/g, '\\$&')}%`})`,
      );
    }
    const where = this.scope(...conditions);
    const [counted] = await this.db.select({ n: sql<number>`count(*)` }).from(runs).where(where);
    const total = Number(counted?.n ?? 0);
    const dir = query.order === 'asc' ? asc : desc;
    const key = {
      when: runs.createdAt,
      name: sql`lower(${runs.refName})`,
      status: runs.status,
      duration: runs.durationMs,
    }[query.sort];
    const order =
      query.sort === 'duration'
        ? sql`${runs.durationMs} ${sql.raw(query.order === 'asc' ? 'asc' : 'desc')} nulls last`
        : dir(key);
    const rows = await this.select()
      .where(where)
      .orderBy(order, dir(runs.createdAt), dir(runs.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    return { rows: rows.map(RunRepository.flat), total };
  }

  // Finished top-level runs per local day (tz: minutes east of UTC) since `from`. Failed counts
  // error too.
  async dailyTotals(from: Date, tz: number): Promise<DayTotals[]> {
    const rows = await rowsOf<{
      day: string;
      runs: string | number;
      passed: string | number;
      failed: string | number;
      total_ms: string | number | null;
    }>(
      this.db,
      sql`select to_char((finished_at at time zone 'UTC') + make_interval(mins => ${tz}), 'YYYY-MM-DD') as day,
          count(*) as runs,
          count(*) filter (where status = 'passed') as passed,
          count(*) filter (where status in ('failed', 'error')) as failed,
          coalesce(sum(duration_ms), 0) as total_ms
        from ${runs}
        where workspace_id = ${this.workspaceId()} and parent_run_id is null
          and status in ${FINISHED} and finished_at >= ${from.toISOString()}::timestamptz
        group by 1`,
    );
    return rows.map((r) => ({
      day: r.day,
      runs: Number(r.runs),
      passed: Number(r.passed),
      failed: Number(r.failed),
      totalMs: Number(r.total_ms ?? 0),
    }));
  }

  // When the oldest finished top-level run kept here finished.
  async oldestFinishedAt(): Promise<Date | null> {
    const [row] = await rowsOf<{ at: Date | string | null }>(
      this.db,
      sql`select min(finished_at) as at from ${runs}
        where workspace_id = ${this.workspaceId()} and parent_run_id is null and status in ${FINISHED}`,
    );
    return row?.at ? new Date(row.at) : null;
  }

  // Failed or errored top-level runs that finished after `since`, newest first.
  async failuresSince(since: Date, limit: number): Promise<RunRow[]> {
    const rows = await this.select()
      .where(
        this.scope(
          isNull(runs.parentRunId),
          inArray(runs.status, ['failed', 'error']),
          sql`${runs.finishedAt} > ${since.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(desc(runs.finishedAt), desc(runs.id))
      .limit(limit);
    return rows.map(RunRepository.flat);
  }

  // The longest response per method and URL among request steps (nested ones included) of
  // top-level runs finished since `from`. A polled step counts its whole poll. Only these fields
  // leave the database, never the stored bodies.
  async slowestSteps(from: Date, limit: number): Promise<SlowStep[]> {
    const ws = this.workspaceId();
    const rows = await rowsOf<{
      method: string;
      url: string;
      endpoint_method: string | null;
      endpoint_path: string | null;
      max_ms: string | number;
    }>(
      this.db,
      sql`select s->'request'->>'method' as method, s->'request'->>'url' as url,
          d.method as endpoint_method, d.path as endpoint_path,
          max(case when jsonb_typeof(s->'poll') = 'object' then (s->>'durationMs')::int
                   else (s->'response'->>'durationMs')::int end) as max_ms
        from ${runSteps} rs
        join ${runs} r on r.id = rs.run_id
        cross join lateral jsonb_path_query(rs.data, 'strict $.** ? (@.type == "api" || @.type == "request")') as s
        left join ${apiDefinitions} d on d.workspace_id = ${ws} and d.id::text = s->>'apiId'
        where rs.workspace_id = ${ws} and r.parent_run_id is null
          and r.finished_at >= ${from.toISOString()}::timestamptz
          and jsonb_typeof(s->'request') = 'object'
          and (jsonb_typeof(s->'response') = 'object' or jsonb_typeof(s->'poll') = 'object')
        group by 1, 2, 3, 4
        order by 5 desc nulls last
        limit ${limit}`,
    );
    return rows.map((r) => ({
      method: r.endpoint_method ?? r.method,
      url: r.url,
      endpointPath: r.endpoint_path,
      maxMs: Number(r.max_ms),
    }));
  }

  // Deletes the oldest finished top-level runs beyond `limit`, with their member runs and steps.
  // Queued and running runs are never pruned. Returns every run deleted, members included, with
  // its screenshot count, so their screenshots can be deleted too.
  async prune(limit: number): Promise<DeletedRun[]> {
    const ws = this.workspaceId();
    const rows = await rowsOf<{ id: string; screenshot_count: number }>(
      this.db,
      sql`with doomed as (
          select id from ${runs}
          where workspace_id = ${ws} and parent_run_id is null and status not in ('queued', 'running')
          order by created_at desc, id desc
          offset ${limit}
        )
        delete from ${runs}
        where workspace_id = ${ws}
          and (id in (select id from doomed) or parent_run_id in (select id from doomed))
        returning id, screenshot_count`,
    );
    return this.dropAiResults(
      rows.map((r) => ({ id: r.id, screenshotCount: Number(r.screenshot_count) })),
    );
  }

  // Deletes a run with its member runs and steps; [] when it isn't in this workspace.
  async deleteTree(id: string): Promise<DeletedRun[]> {
    const ws = this.workspaceId();
    const rows = await rowsOf<{ id: string; screenshot_count: number }>(
      this.db,
      sql`delete from ${runs}
        where workspace_id = ${ws} and (id = ${id} or parent_run_id = ${id})
        returning id, screenshot_count`,
    );
    return this.dropAiResults(
      rows.map((r) => ({ id: r.id, screenshotCount: Number(r.screenshot_count) })),
    );
  }

  // Numbers the run's next screenshot (1, 2, 3…), or null once it has `max`.
  async nextScreenshot(id: string, max: number): Promise<number | null> {
    const rows = await this.db
      .update(runs)
      .set({ screenshotCount: sql`${runs.screenshotCount} + 1` })
      .where(
        and(
          eq(runs.workspaceId, this.workspaceId()),
          eq(runs.id, id),
          sql`${runs.screenshotCount} < ${max}`,
        ),
      )
      .returning({ n: runs.screenshotCount });
    return rows[0]?.n ?? null;
  }

  // One origin's top-level runs with their size (the run plus its member runs): a schedule's
  // (by trigger_ref_id) or, with refId null, every CI run of the workspace.
  async originRuns(
    type: 'schedule' | 'ci',
    refId: string | null,
  ): Promise<
    Array<{ id: string; status: RunStatus; createdAt: Date; finishedAt: Date | null; size: number }>
  > {
    const members = sql<number>`(select count(*)::int from ${runs} m where m.parent_run_id = ${runs.id})`;
    const rows = await this.db
      .select({
        id: runs.id,
        status: runs.status,
        createdAt: runs.createdAt,
        finishedAt: runs.finishedAt,
        members,
      })
      .from(runs)
      .where(
        this.scope(
          eq(runs.trigger, type),
          isNull(runs.parentRunId),
          refId === null ? undefined : eq(runs.triggerRefId, refId),
        ),
      )
      .orderBy(desc(runs.createdAt), desc(runs.id));
    return rows.map(({ members: n, ...r }) => ({ ...r, size: 1 + Number(n) }));
  }

  // How many top-level runs of this origin are waiting to start in the workspace.
  async waitingCount(trigger: 'schedule' | 'ci'): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(runs)
      .where(
        this.scope(eq(runs.trigger, trigger), isNull(runs.parentRunId), eq(runs.status, 'queued')),
      );
    return row?.n ?? 0;
  }

  // Whether a schedule or CI token has a run waiting or going (its member runs aside).
  async activeFor(triggerRefId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: runs.id })
      .from(runs)
      .where(
        this.scope(
          eq(runs.triggerRefId, triggerRefId),
          isNull(runs.parentRunId),
          inArray(runs.status, ['queued', 'running']),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  // At start-up, in every workspace: the scheduled runs a stopped server left queued or running.
  async activeScheduled(): Promise<
    Array<{ workspaceId: string; scheduleId: string; runNumber: number; createdAt: Date }>
  > {
    if (currentContext()?.kind !== 'system') {
      throw new Error('activeScheduled touches every workspace: call it inside asSystem().');
    }
    const rows = await this.db
      .select({
        workspaceId: runs.workspaceId,
        scheduleId: runs.triggerRefId,
        runNumber: runs.runNumber,
        createdAt: runs.createdAt,
      })
      .from(runs)
      .where(
        and(
          eq(runs.trigger, 'schedule'),
          isNull(runs.parentRunId),
          inArray(runs.status, ['queued', 'running']),
        ),
      );
    return rows.flatMap((r) => (r.scheduleId ? [{ ...r, scheduleId: r.scheduleId }] : []));
  }

  // At start-up: runs left queued or running by a stopped server can never finish.
  // Touches every workspace, so it needs asSystem().
  async markInterrupted(): Promise<number> {
    const ctx = currentContext();
    if (ctx?.kind !== 'system') {
      throw new Error('markInterrupted touches every workspace: call it inside asSystem().');
    }
    const failure = { stepIndex: -1, stepName: '', message: INTERRUPTED_MESSAGE };
    const rows = await rowsOf<{ id: string }>(
      this.db,
      sql`update ${runs} set status = 'error', finished_at = now(),
          duration_ms = case when started_at is null then null
            else (extract(epoch from (now() - started_at)) * 1000)::int end,
          failure = coalesce(failure, ${JSON.stringify(failure)}::jsonb)
        where status in ('queued', 'running') returning id`,
    );
    return rows.length;
  }
}
