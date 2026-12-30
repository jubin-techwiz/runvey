import { and, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { requestFiles, testCases, workflows, workflowVersions } from '../db/schema/index.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type RequestFileRow = typeof requestFiles.$inferSelect;
export type RequestFileValues = Pick<
  RequestFileRow,
  'filename' | 'contentType' | 'sizeBytes' | 'createdBy'
>;

// Any `fileId` anywhere in a JSON document equal to the file's id.
const refers = (column: unknown) =>
  sql`jsonb_path_exists(${column}, '$.**.fileId ? (@ == $id)', jsonb_build_object('id', ${requestFiles.id}::text))`;

// The current workspace's uploaded request files.
export class RequestFileRepository extends WorkspaceRepository<typeof requestFiles> {
  constructor(db: Db) {
    super(db, requestFiles);
  }

  add(values: RequestFileValues): Promise<RequestFileRow> {
    return this.insert({ ...values, id: crypto.randomUUID() });
  }

  // Files in every workspace uploaded before `cutoff` that no test case, workflow or kept workflow
  // version refers to. Not workspace-scoped: the sweep runs outside any request.
  static unreferencedBefore(
    db: Db,
    cutoff: Date,
  ): Promise<Pick<RequestFileRow, 'id' | 'workspaceId'>[]> {
    return db
      .select({ id: requestFiles.id, workspaceId: requestFiles.workspaceId })
      .from(requestFiles)
      .where(
        and(
          lt(requestFiles.createdAt, cutoff),
          sql`not exists (select 1 from ${testCases} where ${testCases.workspaceId} = ${requestFiles.workspaceId} and ${refers(testCases.request)})`,
          sql`not exists (select 1 from ${workflows} where ${workflows.workspaceId} = ${requestFiles.workspaceId} and ${refers(workflows.steps)})`,
          sql`not exists (select 1 from ${workflowVersions} where ${workflowVersions.workspaceId} = ${requestFiles.workspaceId} and ${refers(workflowVersions.content)})`,
        ),
      );
  }

  static async deleteIds(db: Db, ids: string[]): Promise<void> {
    if (ids.length > 0) await db.delete(requestFiles).where(inArray(requestFiles.id, ids));
  }
}
