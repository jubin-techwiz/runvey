import { asc, eq, type InferSelectModel, inArray, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../db/client.ts';
import { suites, testCases, workflows } from '../db/schema/index.ts';
import { type NewRow, WorkspaceRepository, type WorkspaceTable } from './workspace-repository.ts';

type EditableTable = WorkspaceTable & { name: PgColumn; updatedAt: PgColumn; createdBy: PgColumn };
type Managed = 'id' | 'workspaceId' | 'createdBy' | 'createdAt' | 'updatedAt';
// Only the fields given change; a field left undefined keeps its value.
export type Patch<V> = { [K in keyof V]?: V[K] | undefined };

const withoutUndefined = <V extends object>(v: V) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));

// Create, list and change with optimistic concurrency, shared by test cases, workflows and suites.
abstract class EditableRepository<T extends EditableTable, V> extends WorkspaceRepository<T> {
  async create(values: V, createdBy: string | null): Promise<InferSelectModel<T>> {
    return this.insert({ ...values, id: crypto.randomUUID(), createdBy } as NewRow<T>);
  }

  get(id: string): Promise<InferSelectModel<T> | undefined> {
    return this.findById(id);
  }

  async list(): Promise<InferSelectModel<T>[]> {
    return (await this.db
      .select()
      .from(this.table as PgTable)
      .where(this.scope())
      .orderBy(asc(sql`lower(${this.table.name})`))) as InferSelectModel<T>[];
  }

  async findByIds(ids: string[]): Promise<InferSelectModel<T>[]> {
    if (ids.length === 0) return [];
    return (await this.db
      .select()
      .from(this.table as PgTable)
      .where(this.scope(inArray(this.table.id, ids)))) as InferSelectModel<T>[];
  }

  // Undefined when the row doesn't exist or, given `expectedUpdatedAt`, was changed since.
  change(
    id: string,
    patch: Patch<V>,
    expectedUpdatedAt?: Date,
  ): Promise<InferSelectModel<T> | undefined> {
    return this.update(
      id,
      { ...withoutUndefined(patch), updatedAt: new Date() } as never,
      // The API shows times to the millisecond; Postgres keeps microseconds.
      expectedUpdatedAt
        ? sql`date_trunc('milliseconds', ${this.table.updatedAt}) = ${expectedUpdatedAt.toISOString()}::timestamptz`
        : undefined,
    );
  }

  // Rows whose JSON column contains `fragment`, using the column's GIN index.
  protected async containing(
    column: PgColumn,
    fragment: unknown,
  ): Promise<{ id: string; name: string }[]> {
    const where: SQL = this.scope(sql`${column} @> ${JSON.stringify(fragment)}::jsonb`);
    return (await this.db
      .select({ id: this.table.id, name: this.table.name })
      .from(this.table as PgTable)
      .where(where)
      .orderBy(asc(sql`lower(${this.table.name})`))) as { id: string; name: string }[];
  }
}

export type TestCaseRow = typeof testCases.$inferSelect;
export type WorkflowRow = typeof workflows.$inferSelect;
export type SuiteRow = typeof suites.$inferSelect;
export type TestCaseValues = Omit<typeof testCases.$inferInsert, Managed>;
export type WorkflowValues = Omit<typeof workflows.$inferInsert, Managed>;
export type SuiteValues = Omit<typeof suites.$inferInsert, Managed>;

export class TestCaseRepository extends EditableRepository<typeof testCases, TestCaseValues> {
  constructor(db: Db) {
    super(db, testCases);
  }
}

export class WorkflowRepository extends EditableRepository<typeof workflows, WorkflowValues> {
  constructor(db: Db) {
    super(db, workflows);
  }

  // The same repository on a transaction.
  on(tx: Db): WorkflowRepository {
    return new WorkflowRepository(tx);
  }

  // The row, locked until the transaction ends, so two saves can't take the same version number.
  async lock(id: string): Promise<WorkflowRow | undefined> {
    const rows = await this.db
      .select()
      .from(workflows)
      .where(this.scope(eq(workflows.id, id)))
      .for('update')
      .limit(1);
    return rows[0];
  }

  // Workflows with a step that runs this one.
  usingWorkflow(id: string): Promise<{ id: string; name: string }[]> {
    return this.containing(workflows.steps, [{ type: 'workflow', workflowId: id }]);
  }
}

export class SuiteRepository extends EditableRepository<typeof suites, SuiteValues> {
  constructor(db: Db) {
    super(db, suites);
  }

  // Suites that include this test case or workflow.
  including(kind: 'test-case' | 'workflow', id: string): Promise<{ id: string; name: string }[]> {
    return this.containing(suites.members, [{ kind, id }]);
  }
}
