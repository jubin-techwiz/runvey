import type {
  NotifyOn,
  RunStatus,
  ScheduleAlertState,
  ScheduleCatchUp,
  ScheduleOverlap,
  TestKind,
} from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { runs } from './runs.ts';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

// A test, workflow or suite that runs on a cron in a time zone. The scheduler polls next_run_at.
// target_id and environment_id carry no foreign key on purpose: when either is deleted, the
// schedule shows it and its next run is an error run with the reason, never a silent change.
export const schedules = pgTable(
  'schedules',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    enabled: boolean('enabled').notNull().default(true),
    targetKind: text('target_kind').$type<TestKind>().notNull(),
    targetId: text('target_id').notNull(),
    environmentId: text('environment_id'),
    cron: text('cron').notNull(),
    timezone: text('timezone').notNull(),
    overlap: text('overlap').$type<ScheduleOverlap>().notNull().default('skip'),
    catchUp: text('catch_up').$type<ScheduleCatchUp>().notNull().default('skip'),
    keepRuns: integer('keep_runs').notNull().default(50),
    keepFailedDays: integer('keep_failed_days').notNull().default(30),
    notifyChannelIds: text('notify_channel_ids').array().notNull().default([]),
    notifyOn: text('notify_on').$type<NotifyOn>().notNull().default('state-change'),
    notifyAfterFailures: integer('notify_after_failures').notNull().default(1),
    // Null while the schedule is off.
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunId: text('last_run_id').references(() => runs.id, { onDelete: 'set null' }),
    lastRunStatus: text('last_run_status').$type<RunStatus>(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    alertState: text('alert_state').$type<ScheduleAlertState>().notNull().default('ok'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('schedules_workspace_id').on(t.workspaceId),
    // The scheduler's question: which enabled schedules are due?
    index('schedules_due').on(t.nextRunAt).where(sql`${t.enabled}`),
  ],
);

// What happened at a due time instead of a run: skipped (still running), missed (Runvey was down)
// or interrupted (Runvey stopped during the run).
export const scheduleEvents = pgTable(
  'schedule_events',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    scheduleId: text('schedule_id')
      .notNull()
      .references(() => schedules.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'skipped' | 'missed' | 'interrupted'>().notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    reason: text('reason').notNull().default(''),
  },
  (t) => [index('schedule_events_schedule_at').on(t.scheduleId, t.at)],
);
