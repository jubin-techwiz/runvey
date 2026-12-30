import type { Assertion, RequestSpec, SuiteMember, WorkflowStep } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { apiDefinitions } from './api-definitions.ts';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

const common = {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

// One request with its assertions. environment_id has no foreign key on purpose: a deleted
// override must be noticed at run time (409), not silently cleared to "no environment".
export const testCases = pgTable(
  'test_cases',
  {
    ...common,
    tags: text('tags').array().notNull().default([]),
    // The catalog endpoint it was made from. Deleting the endpoint keeps the test.
    apiId: text('api_id').references(() => apiDefinitions.id, { onDelete: 'set null' }),
    environmentId: text('environment_id'),
    request: jsonb('request').$type<RequestSpec>().notNull(),
    assertions: jsonb('assertions').$type<Assertion[]>().notNull().default([]),
  },
  (t) => [
    index('test_cases_workspace_id').on(t.workspaceId),
    index('test_cases_workspace_name').on(t.workspaceId, sql`lower(${t.name})`),
    index('test_cases_api_id').on(t.apiId),
  ],
);

// Steps that run in order and pass values along. Steps refer to endpoints and other workflows by
// id inside the JSON; the GIN index finds the workflows that use one.
export const workflows = pgTable(
  'workflows',
  {
    ...common,
    tags: text('tags').array().notNull().default([]),
    environmentId: text('environment_id'),
    variables: jsonb('variables').$type<{ name: string; value: string }[]>().notNull().default([]),
    steps: jsonb('steps').$type<WorkflowStep[]>().notNull().default([]),
    // The current version in workflow_versions.
    version: integer('version').notNull().default(1),
  },
  (t) => [
    index('workflows_workspace_id').on(t.workspaceId),
    index('workflows_workspace_name').on(t.workspaceId, sql`lower(${t.name})`),
    index('workflows_steps').using('gin', t.steps.op('jsonb_path_ops')),
  ],
);

// Test cases and workflows run one after another, every member always runs.
export const suites = pgTable(
  'suites',
  {
    ...common,
    members: jsonb('members').$type<SuiteMember[]>().notNull().default([]),
  },
  (t) => [
    index('suites_workspace_id').on(t.workspaceId),
    index('suites_workspace_name').on(t.workspaceId, sql`lower(${t.name})`),
    index('suites_members').using('gin', t.members.op('jsonb_path_ops')),
  ],
);
