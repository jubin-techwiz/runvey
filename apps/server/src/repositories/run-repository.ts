import type { RunListQuery } from '@runvey/contracts';
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { currentContext } from '../context/request-context.ts';
import { type Db, rowsOf } from '../db/client.ts';
import { runCounters, runSteps, runs, users } from '../db/schema/index.ts';
import { likeContains } from '../util/text.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

type RunTableRow = typeof runs.$inferSelect;
export type RunRow = RunTableRow & { startedByName: string | null };
export type NewRunValues = Omit<
  typeof runs.$inferInsert,
  'id' | 'workspaceId' | 'createdAt' | 'trigger'
>;
export type RunPatch = Partial<
  Pick<RunTableRow, 'status' | 'startedAt' | 'finishedAt' | 'durationMs' | 'counts' | 'failure'>
>;
export type RunWithSteps = RunRow & { steps: unknown[]; children: RunRow[] };

export const INTERRUPTED_MESSAGE = 'Runvey restarted during this run.';

const columns = {
  run: runs,
  startedByName: users.displayName,
};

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
    const row = await this.update(id, patch);
    return row ? this.find(id) : undefined;
  }

  // Writes (or replaces) one step of a run in this workspace; a run elsewhere is ignored.
  async putStep(runId: string, index: number, data: unknown): Promise<void> {
    const ws = this.workspaceId();
    await this.db.execute(
      sql`insert into ${runSteps} (run_id, workspace_id, index, data)
          select ${runId}, ${ws}, ${index}, ${JSON.stringify(data)}::jsonb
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

  // Deletes the oldest finished top-level runs beyond `limit` (their member runs and steps go with
  // them). Queued and running runs are never pruned.
  async prune(limit: number): Promise<number> {
    const ws = this.workspaceId();
    const rows = await rowsOf<{ id: string }>(
      this.db,
      sql`delete from ${runs} where id in (
          select id from ${runs}
          where workspace_id = ${ws} and parent_run_id is null and status not in ('queued', 'running')
          order by created_at desc, id desc
          offset ${limit}
        ) returning id`,
    );
    return rows.length;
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
