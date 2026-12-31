import type { StartedRun } from '@runvey/contracts';
import type { Logger } from 'pino';
import { asSystem, runInWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { conflict, notFound } from '../errors.ts';
import { RunRepository, type RunRow } from '../repositories/run-repository.ts';
import {
  type DueSchedule,
  ScheduleEventRepository,
  ScheduleRepository,
  type ScheduleRow,
} from '../repositories/schedule-repository.ts';
import { nextRunAfter } from '../util/cron.ts';
import type { RunService } from './run-service.ts';

export const SCHEDULE_BUSY = 'This schedule is running now. Wait for it to finish.';
export const SKIPPED_BUSY = 'Skipped: the previous run was still going.';
export const SKIPPED_WAITING = 'Skipped: a run is already waiting for the previous one to finish.';
export const missedReason = (at: Date, timezone: string) =>
  `Missed: Runvey wasn't running at ${new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at)}.`;
const interruptedReason = (runNumber: number) =>
  `Interrupted: Runvey stopped while run #${runNumber} was going.`;

const FAILED = new Set(['failed', 'error']);
const SCHEDULER = { kind: 'system' as const, name: 'Scheduler' };

const inWorkspace = <R>(workspaceId: string, fn: () => R): R =>
  runInWorkspace({ workspaceId, role: 'owner', actor: SCHEDULER }, fn);

// At start-up, before runs left going are marked as errors: a scheduled run a stopped server left
// queued or running is noted on its schedule as interrupted.
export async function recoverInterruptedSchedules(db: Db): Promise<number> {
  const left = await asSystem('find scheduled runs left by a restart', () =>
    new RunRepository(db).activeScheduled(),
  );
  for (const run of left) {
    await inWorkspace(run.workspaceId, async () => {
      if (!(await new ScheduleRepository(db).findById(run.scheduleId))) return;
      await new ScheduleEventRepository(db).add({
        scheduleId: run.scheduleId,
        kind: 'interrupted',
        at: run.createdAt,
        reason: interruptedReason(run.runNumber),
      });
    });
  }
  return left.length;
}

export type ScheduledRunFinished = (
  schedule: ScheduleRow,
  run: RunRow,
  failuresBefore: number,
) => void | Promise<void>;

// Starts schedules' runs when they are due: polls next_run_at every few seconds (no timer per
// schedule), claims each due schedule with a compare-and-set before anything runs (Ruling R1),
// and plans the next run from now. Whether a schedule is busy is read from the runs table, so a
// restart or a second process sees the same truth.
export class Scheduler {
  private readonly db: Db;
  private readonly runs: RunService;
  private readonly now: () => Date;
  private readonly tickMs: number;
  private readonly missedAfterMs: number;
  private readonly logger: Logger | undefined;
  private readonly onRunFinished: ScheduledRunFinished | undefined;
  // A test seam: runs after a tick read the due list, before it claims anything.
  private readonly afterDueRead: (() => Promise<void>) | undefined;
  private readonly schedules: ScheduleRepository;
  private readonly runRepo: RunRepository;
  private readonly events: ScheduleEventRepository;
  // Due runs waiting for a busy run of their schedule (overlap: queue): at most one each.
  private readonly waiting = new Map<string, { workspaceId: string; at: Date }>();
  private readonly handling = new Set<Promise<void>>();
  private timer: NodeJS.Timeout | undefined;
  private ticking: Promise<void> | undefined;

  constructor(deps: {
    db: Db;
    runs: RunService;
    now?: () => Date;
    tickSeconds: number;
    missedAfterSeconds: number;
    logger?: Logger;
    onRunFinished?: ScheduledRunFinished;
    afterDueRead?: () => Promise<void>;
  }) {
    this.db = deps.db;
    this.runs = deps.runs;
    this.now = deps.now ?? (() => new Date());
    this.tickMs = deps.tickSeconds * 1000;
    this.missedAfterMs = deps.missedAfterSeconds * 1000;
    this.logger = deps.logger;
    this.onRunFinished = deps.onRunFinished;
    this.afterDueRead = deps.afterDueRead;
    this.schedules = new ScheduleRepository(deps.db);
    this.runRepo = new RunRepository(deps.db);
    this.events = new ScheduleEventRepository(deps.db);
  }

  async start(): Promise<void> {
    await recoverInterruptedSchedules(this.db);
    const unplanned = await asSystem('plan schedules without a next run', () =>
      this.schedules.unplannedAcrossWorkspaces(),
    );
    for (const s of unplanned) {
      await asSystem('plan a schedule', () =>
        this.schedules.planAcrossWorkspaces(s.id, nextRunAfter(s.cron, s.timezone, this.now())),
      );
    }
    this.stop();
    this.timer = setInterval(() => {
      this.tick().catch((err: unknown) => this.logger?.error({ err }, 'scheduler tick failed'));
    }, this.tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  // One pass. A pass still going is joined, never run twice at once in one process.
  tick(): Promise<void> {
    this.ticking ??= this.pass().finally(() => {
      this.ticking = undefined;
    });
    return this.ticking;
  }

  // Resolves once every finished run handed to runFinished has been recorded (for tests).
  async idle(): Promise<void> {
    while (this.handling.size > 0) await Promise.allSettled([...this.handling]);
  }

  // Run now (Ruling R3): a run of the schedule's target labelled with the schedule, started by a
  // person. It works on a paused schedule, is refused while one is going, and never alerts.
  async runNow(scheduleId: string, userId: string): Promise<StartedRun> {
    const schedule = await this.schedules.findById(scheduleId);
    if (!schedule) throw notFound('No such schedule.');
    if (await this.runRepo.activeFor(schedule.id)) throw conflict(SCHEDULE_BUSY);
    const { runId } = await this.runs.startUnattended({
      ...this.unattended(schedule),
      startedBy: userId,
    });
    return { runId };
  }

  async isBusy(scheduleId: string): Promise<boolean> {
    return this.runRepo.activeFor(scheduleId);
  }

  // RunService's onFinished: records a schedule's run. Only timetable runs move the failure count.
  runFinished(run: RunRow): void {
    if (run.trigger !== 'schedule' || !run.triggerRefId || run.parentRunId) return;
    const job = inWorkspace(run.workspaceId, () => this.record(run, run.triggerRefId as string))
      .catch((err: unknown) =>
        this.logger?.error({ err, runId: run.id }, 'could not record a scheduled run'),
      )
      .finally(() => this.handling.delete(job));
    this.handling.add(job);
  }

  private async record(run: RunRow, scheduleId: string): Promise<void> {
    const schedule = await this.schedules.findById(scheduleId);
    if (!schedule) return;
    const timetable = run.startedBy === null;
    const before = schedule.consecutiveFailures;
    const after = !timetable
      ? undefined
      : FAILED.has(run.status)
        ? before + 1
        : run.status === 'passed'
          ? 0
          : before;
    const at = run.finishedAt ?? run.createdAt;
    const updated = await this.schedules.recordRun(
      schedule.id,
      { id: run.id, status: run.status, at },
      after,
    );
    await this.runs
      .pruneOrigin('schedule', schedule.id, {
        keepRuns: schedule.keepRuns,
        keepFailedDays: schedule.keepFailedDays,
      })
      .catch((err: unknown) =>
        this.logger?.warn({ err, scheduleId: schedule.id }, "could not prune a schedule's runs"),
      );
    await this.onRunFinished?.(updated ?? schedule, run, before);
  }

  private async pass(): Promise<void> {
    const now = this.now();
    await this.startWaiting();
    const due = await asSystem('find due schedules', () => this.schedules.dueAcrossWorkspaces(now));
    if (due.length > 0) await this.afterDueRead?.();
    for (const schedule of due) {
      try {
        await this.fire(schedule, now);
      } catch (err) {
        this.logger?.error({ err, scheduleId: schedule.id }, 'could not start a scheduled run');
      }
    }
  }

  private async fire(schedule: DueSchedule, now: Date): Promise<void> {
    const planned = schedule.nextRunAt;
    if (!planned) return;
    const next = nextRunAfter(schedule.cron, schedule.timezone, now);
    await inWorkspace(schedule.workspaceId, async () => {
      // The next run is saved before this one starts: a crash can lose a run, never repeat it.
      const claimed = await this.schedules.claim(schedule.id, planned, next);
      if (!claimed || schedule.workspaceArchived) return;
      if (now.getTime() - planned.getTime() > this.missedAfterMs && claimed.catchUp === 'skip') {
        await this.note(claimed, 'missed', planned, missedReason(planned, claimed.timezone));
        return;
      }
      if (await this.runRepo.activeFor(claimed.id)) {
        if (claimed.overlap === 'queue' && !this.waiting.has(claimed.id)) {
          this.waiting.set(claimed.id, { workspaceId: claimed.workspaceId, at: planned });
          return;
        }
        const reason = claimed.overlap === 'queue' ? SKIPPED_WAITING : SKIPPED_BUSY;
        await this.note(claimed, 'skipped', planned, reason);
        return;
      }
      await this.runs.startUnattended(this.unattended(claimed));
    });
  }

  // Due runs that waited for a busy one start once it is over, if the schedule is still on.
  private async startWaiting(): Promise<void> {
    for (const [id, entry] of [...this.waiting]) {
      try {
        await inWorkspace(entry.workspaceId, async () => {
          if (await this.runRepo.activeFor(id)) return;
          this.waiting.delete(id);
          const schedule = await this.schedules.findById(id);
          if (!schedule?.enabled) return;
          await this.runs.startUnattended(this.unattended(schedule));
        });
      } catch (err) {
        this.waiting.delete(id);
        this.logger?.error({ err, scheduleId: id }, 'could not start a waiting scheduled run');
      }
    }
  }

  private unattended(schedule: ScheduleRow) {
    return {
      target: { kind: schedule.targetKind, id: schedule.targetId },
      environmentId: schedule.environmentId,
      trigger: { type: 'schedule' as const, refId: schedule.id, name: schedule.name },
    };
  }

  private note(
    schedule: ScheduleRow,
    kind: 'skipped' | 'missed',
    at: Date,
    reason: string,
  ): Promise<void> {
    return this.events.add({ scheduleId: schedule.id, kind, at, reason });
  }
}
