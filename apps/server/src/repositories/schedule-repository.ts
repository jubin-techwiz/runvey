import { MAX_SCHEDULE_EVENTS } from '@runvey/contracts';
import { and, asc, desc, eq, isNull, lte, notInArray, type SQL, sql } from 'drizzle-orm';
import { currentContext } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { scheduleEvents, schedules, workspaces } from '../db/schema/index.ts';
import { type RowPatch, WorkspaceRepository } from './workspace-repository.ts';

export type ScheduleRow = typeof schedules.$inferSelect;
export type ScheduleValues = Omit<
  typeof schedules.$inferInsert,
  'id' | 'workspaceId' | 'createdAt' | 'updatedAt'
>;
export type ScheduleEventRow = typeof scheduleEvents.$inferSelect;
export type DueSchedule = ScheduleRow & { workspaceArchived: boolean };

function assertSystem(what: string) {
  if (currentContext()?.kind !== 'system') {
    throw new Error(`${what} touches every workspace: call it inside asSystem().`);
  }
}

// Exactly this instant: the API and croner work in milliseconds, Postgres keeps microseconds.
const sameInstant = (planned: Date): SQL =>
  sql`date_trunc('milliseconds', ${schedules.nextRunAt}) = ${planned.toISOString()}::timestamptz`;

// Schedules of the current workspace, and the scheduler's look across every workspace.
export class ScheduleRepository extends WorkspaceRepository<typeof schedules> {
  constructor(db: Db) {
    super(db, schedules);
  }

  list(): Promise<ScheduleRow[]> {
    return this.db
      .select()
      .from(schedules)
      .where(this.scope())
      .orderBy(asc(sql`lower(${schedules.name})`), asc(schedules.createdAt));
  }

  create(values: ScheduleValues): Promise<ScheduleRow> {
    return this.insert({ id: crypto.randomUUID(), ...values });
  }

  change(id: string, patch: Partial<ScheduleValues>): Promise<ScheduleRow | undefined> {
    return this.update(id, { ...patch, updatedAt: new Date() } as RowPatch<typeof schedules>);
  }

  // For Home: failing schedules first (most failures in a row), then enabled ones by next run.
  health(limit: number): Promise<ScheduleRow[]> {
    return this.db
      .select()
      .from(schedules)
      .where(this.scope())
      .orderBy(
        desc(schedules.consecutiveFailures),
        desc(schedules.enabled),
        sql`${schedules.nextRunAt} asc nulls last`,
        asc(sql`lower(${schedules.name})`),
      )
      .limit(limit);
  }

  async count(): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schedules)
      .where(this.scope());
    return row?.n ?? 0;
  }

  // Ruling R1: moves next_run_at on only if it still holds the planned instant, so of two ticks
  // (two processes, or a tick and an edit) exactly one wins. Undefined: someone else got there.
  async claim(id: string, planned: Date, next: Date | null): Promise<ScheduleRow | undefined> {
    return this.update(
      id,
      { nextRunAt: next } as RowPatch<typeof schedules>,
      and(sameInstant(planned), eq(schedules.enabled, true)),
    );
  }

  // Whether its alerts last said failing or ok. Not an edit: updated_at stays.
  async setAlertState(id: string, state: ScheduleRow['alertState']): Promise<void> {
    await this.update(id, { alertState: state } as RowPatch<typeof schedules>);
  }

  // A deleted alert channel drops out of every schedule that listed it.
  async removeChannel(channelId: string): Promise<void> {
    await this.db
      .update(schedules)
      .set({ notifyChannelIds: sql`array_remove(${schedules.notifyChannelIds}, ${channelId})` })
      .where(this.scope(sql`${channelId} = any(${schedules.notifyChannelIds})`));
  }

  // After a run of the schedule: its last result and, for timetable runs, its failure count.
  async recordRun(
    id: string,
    run: { id: string; status: ScheduleRow['lastRunStatus']; at: Date },
    consecutiveFailures?: number,
  ): Promise<ScheduleRow | undefined> {
    return this.update(id, {
      lastRunId: run.id,
      lastRunStatus: run.status,
      lastRunAt: run.at,
      ...(consecutiveFailures === undefined ? {} : { consecutiveFailures }),
    } as RowPatch<typeof schedules>);
  }

  // Enabled schedules due by `now`, in every workspace, oldest first.
  async dueAcrossWorkspaces(now: Date, limit = 500): Promise<DueSchedule[]> {
    assertSystem('dueAcrossWorkspaces');
    const rows = await this.db
      .select({ schedule: schedules, status: workspaces.status })
      .from(schedules)
      .innerJoin(workspaces, eq(workspaces.id, schedules.workspaceId))
      .where(and(eq(schedules.enabled, true), lte(schedules.nextRunAt, now)))
      .orderBy(asc(schedules.nextRunAt))
      .limit(limit);
    return rows.map((r) => ({ ...r.schedule, workspaceArchived: r.status === 'archived' }));
  }

  // Enabled schedules with no next run (left so by an older version or a failed write).
  async unplannedAcrossWorkspaces(): Promise<ScheduleRow[]> {
    assertSystem('unplannedAcrossWorkspaces');
    return this.db
      .select()
      .from(schedules)
      .where(and(eq(schedules.enabled, true), isNull(schedules.nextRunAt)));
  }

  async planAcrossWorkspaces(id: string, next: Date | null): Promise<void> {
    assertSystem('planAcrossWorkspaces');
    await this.db
      .update(schedules)
      .set({ nextRunAt: next })
      .where(and(eq(schedules.id, id), isNull(schedules.nextRunAt)));
  }
}

// Skipped, missed and interrupted entries of the current workspace's schedules.
export class ScheduleEventRepository extends WorkspaceRepository<typeof scheduleEvents> {
  constructor(db: Db) {
    super(db, scheduleEvents);
  }

  // Keeps the newest MAX_SCHEDULE_EVENTS per schedule; real runs are never touched.
  async add(event: Omit<ScheduleEventRow, 'id' | 'workspaceId'>): Promise<void> {
    await this.insert({ id: crypto.randomUUID(), ...event });
    const keep = this.db
      .select({ id: scheduleEvents.id })
      .from(scheduleEvents)
      .where(this.scope(eq(scheduleEvents.scheduleId, event.scheduleId)))
      .orderBy(desc(scheduleEvents.at), desc(scheduleEvents.id))
      .limit(MAX_SCHEDULE_EVENTS);
    await this.db
      .delete(scheduleEvents)
      .where(
        this.scope(
          eq(scheduleEvents.scheduleId, event.scheduleId),
          notInArray(scheduleEvents.id, keep),
        ),
      );
  }

  list(scheduleId: string): Promise<ScheduleEventRow[]> {
    return this.db
      .select()
      .from(scheduleEvents)
      .where(this.scope(eq(scheduleEvents.scheduleId, scheduleId)))
      .orderBy(desc(scheduleEvents.at), desc(scheduleEvents.id))
      .limit(MAX_SCHEDULE_EVENTS);
  }
}
