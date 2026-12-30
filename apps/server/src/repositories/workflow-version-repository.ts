import { and, desc, eq, lte } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { workflowVersions } from '../db/schema/index.ts';

export type { StoredWorkflowChange } from '../db/schema/workflow-versions.ts';

import { WorkspaceRepository } from './workspace-repository.ts';

export type WorkflowVersionRow = typeof workflowVersions.$inferSelect;
export type WorkflowVersionValues = Pick<
  WorkflowVersionRow,
  'workflowId' | 'version' | 'content' | 'change'
>;

// The kept versions of the current workspace's workflows.
export class WorkflowVersionRepository extends WorkspaceRepository<typeof workflowVersions> {
  constructor(db: Db) {
    super(db, workflowVersions);
  }

  // The same repository on a transaction.
  on(tx: Db): WorkflowVersionRepository {
    return new WorkflowVersionRepository(tx);
  }

  add(values: WorkflowVersionValues): Promise<WorkflowVersionRow> {
    return this.insert({ ...values, id: crypto.randomUUID() });
  }

  // Newest first, without content.
  list(workflowId: string): Promise<Pick<WorkflowVersionRow, 'version' | 'change'>[]> {
    return this.db
      .select({ version: workflowVersions.version, change: workflowVersions.change })
      .from(workflowVersions)
      .where(this.scope(eq(workflowVersions.workflowId, workflowId)))
      .orderBy(desc(workflowVersions.version));
  }

  async get(workflowId: string, version: number): Promise<WorkflowVersionRow | undefined> {
    const rows = await this.db
      .select()
      .from(workflowVersions)
      .where(
        this.scope(
          and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.version, version)),
        ),
      )
      .limit(1);
    return rows[0];
  }

  // Keeps the newest `keep` versions up to `current`.
  async trim(workflowId: string, current: number, keep: number): Promise<void> {
    await this.db
      .delete(workflowVersions)
      .where(
        this.scope(
          and(
            eq(workflowVersions.workflowId, workflowId),
            lte(workflowVersions.version, current - keep),
          ),
        ),
      );
  }
}
