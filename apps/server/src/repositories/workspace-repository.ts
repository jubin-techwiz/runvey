import { and, eq, type InferInsertModel, type InferSelectModel, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';

// Any table whose rows belong to one workspace.
export type WorkspaceTable = PgTable & { id: PgColumn; workspaceId: PgColumn };

export type NewRow<T extends WorkspaceTable> = Omit<InferInsertModel<T>, 'workspaceId'>;
export type RowPatch<T extends WorkspaceTable> = Partial<
  Omit<InferInsertModel<T>, 'workspaceId' | 'id'>
>;

// The only way to read or write workspace-owned rows. Every query is filtered by the workspace in
// the request context, so a missing context throws and another workspace's ids simply aren't found.
export abstract class WorkspaceRepository<T extends WorkspaceTable> {
  protected readonly db: Db;
  protected readonly table: T;

  constructor(db: Db, table: T) {
    this.db = db;
    this.table = table;
  }

  protected workspaceId(): string {
    return requireWorkspace(this.constructor.name).workspaceId;
  }

  // The workspace filter, joined with any extra conditions.
  protected scope(...conditions: (SQL | undefined)[]): SQL {
    return and(eq(this.table.workspaceId, this.workspaceId()), ...conditions) as SQL;
  }

  async findAll(): Promise<InferSelectModel<T>[]> {
    const where = this.scope();
    // Drizzle's generics can't follow a table type parameter through the query builder.
    return (await this.db
      .select()
      .from(this.table as PgTable)
      .where(where)) as InferSelectModel<T>[];
  }

  async findById(id: string): Promise<InferSelectModel<T> | undefined> {
    const where = this.scope(eq(this.table.id, id));
    const rows = await this.db
      .select()
      .from(this.table as PgTable)
      .where(where)
      .limit(1);
    return rows[0] as InferSelectModel<T> | undefined;
  }

  async insert(values: NewRow<T>): Promise<InferSelectModel<T>> {
    const row = { ...values, workspaceId: this.workspaceId() } as InferInsertModel<T>;
    const rows = await this.db.insert(this.table).values(row).returning();
    return (rows as InferSelectModel<T>[])[0] as InferSelectModel<T>;
  }

  // `only` adds a condition, such as an expected version, to the row's id.
  async update(
    id: string,
    patch: RowPatch<T>,
    only?: SQL,
  ): Promise<InferSelectModel<T> | undefined> {
    const where = this.scope(
      only ? (and(eq(this.table.id, id), only) as SQL) : eq(this.table.id, id),
    );
    const rows = await this.db
      .update(this.table)
      .set(patch as never)
      .where(where)
      .returning();
    return (rows as InferSelectModel<T>[])[0];
  }

  async delete(id: string): Promise<boolean> {
    const where = this.scope(eq(this.table.id, id));
    const rows = await this.db.delete(this.table).where(where).returning();
    return (rows as unknown[]).length > 0;
  }
}
