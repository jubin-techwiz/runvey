import { asc, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { schedules } from '../db/schema/index.ts';
import { type RowPatch, WorkspaceRepository } from './workspace-repository.ts';

export type ScheduleRow = typeof schedules.$inferSelect;
export type ScheduleValues = Omit<
  typeof schedules.$inferInsert,
  'id' | 'workspaceId' | 'createdAt' | 'updatedAt'
>;

// Schedules of the current workspace.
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

  async count(): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schedules)
      .where(this.scope());
    return row?.n ?? 0;
  }
}
