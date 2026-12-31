import type { WorkflowContent } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { workflows } from './tests.ts';
import { workspaces } from './workspaces.ts';

// How a version came to be. `by` is the display name at the time; `byId` the person, if still
// known. Null for a workflow that existed before history was kept.
export type StoredWorkflowChange = {
  at: string;
  by: string | null;
  byId: string | null;
  via: 'created' | 'edited' | 'restored';
  summary: string;
};

// Every saved change to a workflow's content, numbered per workflow. Only the newest
// RUNVEY_WORKFLOW_VERSIONS are kept; the current one (workflows.version) never goes.
export const workflowVersions = pgTable(
  'workflow_versions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    content: jsonb('content').$type<WorkflowContent>().notNull(),
    change: jsonb('change').$type<StoredWorkflowChange>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('workflow_versions_workflow_version').on(t.workflowId, t.version),
    index('workflow_versions_newest').on(t.workflowId, sql`${t.version} desc`),
  ],
);
