import type { RunAlert, RunStatus, TestKind } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

export type RunCounts = { total: number; passed: number; failed: number; skipped: number };
export type RunFailure = { stepIndex: number; stepName: string; message: string };
export type RunEnvironment = { id: string; name: string; protected: boolean };

// One run of a test case, workflow or suite. A suite's member runs point at it (parent_run_id).
// Nothing here holds a secret: steps are masked before they are written.
export const runs = pgTable(
  'runs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<TestKind>().notNull(),
    // The test that ran. No foreign key: runs outlive the test, and refName keeps its name.
    refId: text('ref_id').notNull(),
    refName: text('ref_name').notNull(),
    runNumber: integer('run_number').notNull(),
    status: text('status').$type<RunStatus>().notNull(),
    // What started it: a person, a schedule or a CI token (trigger_ref_id: the schedule's or
    // token's id; trigger_name: its name then, kept after it's renamed or deleted).
    trigger: text('trigger').$type<'manual' | 'schedule' | 'ci'>().notNull().default('manual'),
    triggerRefId: text('trigger_ref_id'),
    triggerName: text('trigger_name'),
    environment: jsonb('environment').$type<RunEnvironment | null>(),
    environmentSource: text('environment_source')
      .$type<'explicit' | 'item' | 'selected' | 'none'>()
      .notNull(),
    parentRunId: text('parent_run_id').references((): AnyPgColumn => runs.id, {
      onDelete: 'cascade',
    }),
    startedBy: text('started_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    counts: jsonb('counts')
      .$type<RunCounts>()
      .notNull()
      .default({ total: 0, passed: 0, failed: 0, skipped: 0 }),
    failure: jsonb('failure').$type<RunFailure | null>(),
    // The alerts a scheduled run caused, appended once they were sent (see alerts/alerting.ts).
    alerts: jsonb('alerts').$type<RunAlert[] | null>(),
    // Screenshots its browser steps stored, numbered 1..n (blob keys <workspace>/screenshot/<id>-<n>).
    screenshotCount: integer('screenshot_count').notNull().default(0),
    // A failed workflow run's values from just before its failed top-level step, encrypted
    // (AAD run:<id>:resume), so it can be continued there. resume_step_id is 'too-large' when
    // they were over 1 MiB and weren't kept.
    resumeState: text('resume_state'),
    resumeStepId: text('resume_step_id'),
    resumeStepIndex: integer('resume_step_index'),
    // Set on a run that continued another from its failed step.
    resumedFrom: jsonb('resumed_from').$type<{
      runId: string;
      runNumber: number;
      stepIndex: number;
    } | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('runs_workspace_created').on(t.workspaceId, t.createdAt.desc()),
    index('runs_workspace_ref').on(t.workspaceId, t.refId),
    index('runs_parent_run_id').on(t.parentRunId),
    index('runs_active').on(t.status).where(sql`${t.status} in ('queued', 'running')`),
    index('runs_trigger_ref').on(t.workspaceId, t.triggerRefId, t.createdAt.desc()),
  ],
);

// The steps of a run, each a masked RunStep (contracts), written as it completes.
export const runSteps = pgTable(
  'run_steps',
  {
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    data: jsonb('data').$type<unknown>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.index] }),
    index('run_steps_workspace_id').on(t.workspaceId),
  ],
);

// The last run number per test, so numbers keep counting after old runs are pruned.
export const runCounters = pgTable(
  'run_counters',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    refId: text('ref_id').notNull(),
    last: integer('last').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.refId] })],
);
