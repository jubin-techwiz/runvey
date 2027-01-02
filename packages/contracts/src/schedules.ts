import { z } from 'zod';
import { RunStatus, TestKind } from './kinds.ts';

const Id = z.string().min(1).max(64);
const Name = z.string().trim().min(1, 'Give it a name.').max(200);
const Description = z.string().max(2000);

export const MAX_SCHEDULES = 200;

// What to do when a run is due while the previous one is still going.
export const ScheduleOverlap = z.enum(['skip', 'queue']).meta({ id: 'ScheduleOverlap' });
export type ScheduleOverlap = z.infer<typeof ScheduleOverlap>;

// What to do with runs that were due while Runvey wasn't running.
export const ScheduleCatchUp = z.enum(['skip', 'run-once']).meta({ id: 'ScheduleCatchUp' });
export type ScheduleCatchUp = z.infer<typeof ScheduleCatchUp>;

// Once when it starts failing and once when it passes again, or after every failed run.
export const NotifyOn = z.enum(['state-change', 'every-failure']).meta({ id: 'NotifyOn' });
export type NotifyOn = z.infer<typeof NotifyOn>;

export const ScheduleAlertState = z.enum(['ok', 'failing']).meta({ id: 'ScheduleAlertState' });
export type ScheduleAlertState = z.infer<typeof ScheduleAlertState>;

const KeepRuns = z.number().int().min(1).max(500);
const KeepFailedDays = z.number().int().min(0).max(365);
const ChannelIds = z.array(Id).max(50);
const AfterFailures = z.number().int().min(1).max(10);

export const ScheduleRetention = z
  .object({ keepRuns: KeepRuns, keepFailedDays: KeepFailedDays })
  .meta({ id: 'ScheduleRetention' });
export type ScheduleRetention = z.infer<typeof ScheduleRetention>;

export const ScheduleNotify = z
  .object({ channelIds: ChannelIds, on: NotifyOn, afterFailures: AfterFailures })
  .meta({ id: 'ScheduleNotify' });
export type ScheduleNotify = z.infer<typeof ScheduleNotify>;

const Target = z.object({ kind: TestKind, id: Id });

export const Schedule = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    enabled: z.boolean(),
    target: Target,
    // Null, with targetMissing, once the test, workflow or suite was deleted.
    targetName: z.string().nullable(),
    targetMissing: z.boolean(),
    // Null: the target's own environment, else none. Never the one picked in the header.
    environmentId: z.string().nullable(),
    cron: z.string(),
    timezone: z.string(),
    overlap: ScheduleOverlap,
    catchUp: ScheduleCatchUp,
    retention: ScheduleRetention,
    notify: ScheduleNotify,
    // Null while the schedule is off.
    nextRunAt: z.iso.datetime().nullable(),
    lastRun: z.object({ runId: z.string(), status: RunStatus, at: z.iso.datetime() }).nullable(),
    consecutiveFailures: z.number().int(),
    alertState: ScheduleAlertState,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Schedule' });
export type Schedule = z.infer<typeof Schedule>;

export const ScheduleList = z.object({ schedules: z.array(Schedule) }).meta({ id: 'ScheduleList' });
export type ScheduleList = z.infer<typeof ScheduleList>;

const Cron = z.string().max(200);
const Zone = z.string().max(200);

export const CreateScheduleRequest = z
  .object({
    name: Name,
    description: Description.default(''),
    enabled: z.boolean().default(true),
    target: Target,
    environmentId: Id.nullable().default(null),
    cron: Cron,
    timezone: Zone,
    overlap: ScheduleOverlap.default('skip'),
    catchUp: ScheduleCatchUp.default('skip'),
    retention: z
      .object({ keepRuns: KeepRuns.default(50), keepFailedDays: KeepFailedDays.default(30) })
      .prefault({}),
    notify: z
      .object({
        channelIds: ChannelIds.default([]),
        on: NotifyOn.default('state-change'),
        afterFailures: AfterFailures.default(1),
      })
      .prefault({}),
    // Needed when the environment is protected (production).
    confirmProduction: z.boolean().optional(),
  })
  .strict()
  .meta({ id: 'CreateScheduleRequest' });
export type CreateScheduleRequest = z.infer<typeof CreateScheduleRequest>;

// Only the fields sent change, nested ones too: {retention: {keepRuns: 5}} keeps keepFailedDays.
export const UpdateScheduleRequest = z
  .object({
    name: Name.optional(),
    description: Description.optional(),
    enabled: z.boolean().optional(),
    target: Target.optional(),
    environmentId: Id.nullable().optional(),
    cron: Cron.optional(),
    timezone: Zone.optional(),
    overlap: ScheduleOverlap.optional(),
    catchUp: ScheduleCatchUp.optional(),
    retention: z
      .object({ keepRuns: KeepRuns.optional(), keepFailedDays: KeepFailedDays.optional() })
      .strict()
      .optional(),
    notify: z
      .object({
        channelIds: ChannelIds.optional(),
        on: NotifyOn.optional(),
        afterFailures: AfterFailures.optional(),
      })
      .strict()
      .optional(),
    confirmProduction: z.boolean().optional(),
  })
  .strict()
  .meta({ id: 'UpdateScheduleRequest' });
export type UpdateScheduleRequest = z.infer<typeof UpdateScheduleRequest>;

export const SchedulePreviewQuery = z.object({
  cron: z.string().max(200).default(''),
  timezone: z.string().max(200).default(''),
});
export type SchedulePreviewQuery = z.infer<typeof SchedulePreviewQuery>;

// An expression that can't run is a normal answer, with the reason, not an error.
export const SchedulePreview = z
  .discriminatedUnion('valid', [
    z.object({ valid: z.literal(true), next: z.array(z.iso.datetime()) }),
    z.object({ valid: z.literal(false), message: z.string() }),
  ])
  .meta({ id: 'SchedulePreview' });
export type SchedulePreview = z.infer<typeof SchedulePreview>;

// What happened at a due time instead of a run, newest first.
export const ScheduleEvent = z
  .object({
    id: z.string(),
    kind: z.enum(['skipped', 'missed', 'interrupted']),
    at: z.iso.datetime(),
    reason: z.string(),
  })
  .meta({ id: 'ScheduleEvent' });
export type ScheduleEvent = z.infer<typeof ScheduleEvent>;

export const ScheduleEventList = z
  .object({ events: z.array(ScheduleEvent) })
  .meta({ id: 'ScheduleEventList' });
export type ScheduleEventList = z.infer<typeof ScheduleEventList>;

// The most skipped, missed and interrupted entries a schedule keeps.
export const MAX_SCHEDULE_EVENTS = 20;
