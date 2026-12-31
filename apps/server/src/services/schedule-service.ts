import {
  type CreateScheduleRequest,
  MAX_SCHEDULES,
  PRODUCTION_CONFIRM,
  type Schedule,
  type ScheduleEventList,
  type ScheduleList,
  type SchedulePreview,
  type SchedulePreviewQuery,
  type TestKind,
  type UpdateScheduleRequest,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { SCHEDULE_BUSY } from '../execution/scheduler.ts';
import { AlertChannelRepository } from '../repositories/alert-channel-repository.ts';
import { EnvironmentRepository } from '../repositories/environment-repository.ts';
import { RunRepository } from '../repositories/run-repository.ts';
import {
  ScheduleEventRepository,
  ScheduleRepository,
  type ScheduleRow,
  type ScheduleValues,
} from '../repositories/schedule-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import {
  SuiteRepository,
  TestCaseRepository,
  WorkflowRepository,
} from '../repositories/test-repositories.ts';
import type { Keyring } from '../security/encryption.ts';
import { cronProblem, nextRunAfter, nextRunsAfter } from '../util/cron.ts';

const NOT_FOUND = 'No such schedule.';
const PREVIEW_COUNT = 5;

type TargetInfo = { name: string; environmentId: string | null };
const key = (kind: TestKind, id: string) => `${kind}:${id}`;

export function toSchedule(row: ScheduleRow, target: TargetInfo | undefined): Schedule {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    enabled: row.enabled,
    target: { kind: row.targetKind, id: row.targetId },
    targetName: target?.name ?? null,
    targetMissing: !target,
    environmentId: row.environmentId,
    cron: row.cron,
    timezone: row.timezone,
    overlap: row.overlap,
    catchUp: row.catchUp,
    retention: { keepRuns: row.keepRuns, keepFailedDays: row.keepFailedDays },
    notify: {
      channelIds: row.notifyChannelIds,
      on: row.notifyOn,
      afterFailures: row.notifyAfterFailures,
    },
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    lastRun:
      row.lastRunId && row.lastRunStatus && row.lastRunAt
        ? { runId: row.lastRunId, status: row.lastRunStatus, at: row.lastRunAt.toISOString() }
        : null,
    consecutiveFailures: row.consecutiveFailures,
    alertState: row.alertState,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Schedules of the current workspace: what runs, when, where and who hears about failures.
// next_run_at is always worked out from now, so turning a schedule back on never fires a backlog.
export class ScheduleService {
  private readonly repo: ScheduleRepository;
  private readonly events: ScheduleEventRepository;
  private readonly runs: RunRepository;
  private readonly environments: EnvironmentRepository;
  private readonly channels: AlertChannelRepository;
  private readonly testCases: TestCaseRepository;
  private readonly workflows: WorkflowRepository;
  private readonly suites: SuiteRepository;
  private readonly audit: AuditSink;
  private readonly now: () => Date;

  constructor(deps: { db: Db; keyring: Keyring; audit: AuditSink; now?: () => Date }) {
    this.repo = new ScheduleRepository(deps.db);
    this.events = new ScheduleEventRepository(deps.db);
    this.runs = new RunRepository(deps.db);
    this.environments = new EnvironmentRepository(deps.db, new SecretCodec(deps.keyring));
    this.channels = new AlertChannelRepository(deps.db);
    this.testCases = new TestCaseRepository(deps.db);
    this.workflows = new WorkflowRepository(deps.db);
    this.suites = new SuiteRepository(deps.db);
    this.audit = deps.audit;
    this.now = deps.now ?? (() => new Date());
  }

  async list(): Promise<ScheduleList> {
    const rows = await this.repo.list();
    const targets = await this.targets(rows.map((r) => ({ kind: r.targetKind, id: r.targetId })));
    return {
      schedules: rows.map((r) => toSchedule(r, targets.get(key(r.targetKind, r.targetId)))),
    };
  }

  async get(id: string): Promise<Schedule> {
    return this.present(await this.require(id));
  }

  preview(query: SchedulePreviewQuery): SchedulePreview {
    const problem = cronProblem(query.cron, query.timezone);
    if (problem) return { valid: false, message: problem };
    const next = nextRunsAfter(query.cron, query.timezone, this.now(), PREVIEW_COUNT);
    return { valid: true, next: next.map((d) => d.toISOString()) };
  }

  async create(input: CreateScheduleRequest): Promise<Schedule> {
    assertCron(input.cron, input.timezone);
    if ((await this.repo.count()) >= MAX_SCHEDULES) {
      throw badRequest(`A workspace can have at most ${MAX_SCHEDULES} schedules.`);
    }
    const target = await this.requireTarget(input.target.kind, input.target.id);
    await this.assertEnvironment(
      input.environmentId ?? target.environmentId,
      input.confirmProduction,
    );
    const channelIds = await this.checkChannels(input.notify.channelIds);
    const userId = requireWorkspace().userId ?? null;
    const values: ScheduleValues = {
      name: input.name,
      description: input.description,
      enabled: input.enabled,
      targetKind: input.target.kind,
      targetId: input.target.id,
      environmentId: input.environmentId,
      cron: input.cron.trim(),
      timezone: input.timezone,
      overlap: input.overlap,
      catchUp: input.catchUp,
      keepRuns: input.retention.keepRuns,
      keepFailedDays: input.retention.keepFailedDays,
      notifyChannelIds: channelIds,
      notifyOn: input.notify.on,
      notifyAfterFailures: input.notify.afterFailures,
      nextRunAt: input.enabled ? this.nextRun(input.cron, input.timezone) : null,
      createdBy: userId,
      updatedBy: userId,
    };
    const row = await this.repo.create(values);
    this.record('schedule.created', row.id);
    return toSchedule(row, target);
  }

  async update(id: string, input: UpdateScheduleRequest): Promise<Schedule> {
    const stored = await this.require(id);
    const cron = input.cron?.trim() ?? stored.cron;
    const timezone = input.timezone ?? stored.timezone;
    const enabled = input.enabled ?? stored.enabled;
    if (input.cron !== undefined || input.timezone !== undefined) assertCron(cron, timezone);

    const kind = input.target?.kind ?? stored.targetKind;
    const targetId = input.target?.id ?? stored.targetId;
    const environmentId =
      input.environmentId === undefined ? stored.environmentId : input.environmentId;
    const targetChanged = input.target !== undefined;
    const target = targetChanged
      ? await this.requireTarget(kind, targetId)
      : (await this.targets([{ kind, id: targetId }])).get(key(kind, targetId));
    // Choosing where it runs, or turning it back on, is when production must be confirmed.
    const placeChanged =
      targetChanged ||
      (input.environmentId !== undefined && input.environmentId !== stored.environmentId) ||
      (enabled && !stored.enabled);
    if (placeChanged) {
      await this.assertEnvironment(
        environmentId ?? target?.environmentId ?? null,
        input.confirmProduction,
      );
    }

    const patch: Partial<ScheduleValues> = { updatedBy: requireWorkspace().userId ?? null };
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (targetChanged) {
      patch.targetKind = kind;
      patch.targetId = targetId;
    }
    if (input.environmentId !== undefined) patch.environmentId = input.environmentId;
    if (input.cron !== undefined) patch.cron = cron;
    if (input.timezone !== undefined) patch.timezone = timezone;
    if (input.overlap !== undefined) patch.overlap = input.overlap;
    if (input.catchUp !== undefined) patch.catchUp = input.catchUp;
    if (input.retention?.keepRuns !== undefined) patch.keepRuns = input.retention.keepRuns;
    if (input.retention?.keepFailedDays !== undefined) {
      patch.keepFailedDays = input.retention.keepFailedDays;
    }
    if (input.notify?.channelIds !== undefined) {
      patch.notifyChannelIds = await this.checkChannels(input.notify.channelIds);
    }
    if (input.notify?.on !== undefined) patch.notifyOn = input.notify.on;
    if (input.notify?.afterFailures !== undefined) {
      patch.notifyAfterFailures = input.notify.afterFailures;
    }
    const timing =
      cron !== stored.cron || timezone !== stored.timezone || enabled !== stored.enabled;
    if (timing) patch.nextRunAt = enabled ? this.nextRun(cron, timezone) : null;

    const row = await this.repo.change(id, patch);
    if (!row) throw notFound(NOT_FOUND);
    this.record('schedule.updated', id);
    return toSchedule(row, target);
  }

  async eventsOf(id: string): Promise<ScheduleEventList> {
    await this.require(id);
    const rows = await this.events.list(id);
    return {
      events: rows.map((e) => ({
        id: e.id,
        kind: e.kind,
        at: e.at.toISOString(),
        reason: e.reason,
      })),
    };
  }

  async delete(id: string): Promise<void> {
    await this.require(id);
    if (await this.runs.activeFor(id)) throw conflict(SCHEDULE_BUSY);
    if (!(await this.repo.delete(id))) throw notFound(NOT_FOUND);
    this.record('schedule.deleted', id);
  }

  private nextRun(cron: string, timezone: string): Date | null {
    return nextRunAfter(cron, timezone, this.now());
  }

  private async present(row: ScheduleRow): Promise<Schedule> {
    const targets = await this.targets([{ kind: row.targetKind, id: row.targetId }]);
    return toSchedule(row, targets.get(key(row.targetKind, row.targetId)));
  }

  private async require(id: string): Promise<ScheduleRow> {
    const row = await this.repo.findById(id);
    if (!row) throw notFound(NOT_FOUND);
    return row;
  }

  private async requireTarget(kind: TestKind, id: string): Promise<TargetInfo> {
    const found = (await this.targets([{ kind, id }])).get(key(kind, id));
    if (!found) throw notFound('No such test.');
    return found;
  }

  // Names and own environments of the targets that still exist, by kind:id.
  private async targets(refs: { kind: TestKind; id: string }[]): Promise<Map<string, TargetInfo>> {
    const ids = (kind: TestKind) => [
      ...new Set(refs.filter((r) => r.kind === kind).map((r) => r.id)),
    ];
    const [cases, flows, suites] = await Promise.all([
      this.testCases.findByIds(ids('test-case')),
      this.workflows.findByIds(ids('workflow')),
      this.suites.findByIds(ids('suite')),
    ]);
    const out = new Map<string, TargetInfo>();
    for (const r of cases)
      out.set(key('test-case', r.id), { name: r.name, environmentId: r.environmentId });
    for (const r of flows)
      out.set(key('workflow', r.id), { name: r.name, environmentId: r.environmentId });
    for (const r of suites) out.set(key('suite', r.id), { name: r.name, environmentId: null });
    return out;
  }

  // The ids, each once, when every one is a channel of this workspace.
  private async checkChannels(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const found = await this.channels.findByIds(unique);
    if (found.length !== unique.length) {
      throw badRequest('Choose alert channels from this workspace.');
    }
    return unique;
  }

  private async assertEnvironment(id: string | null, confirmed: boolean | undefined) {
    if (id === null) return;
    const env = await this.environments.findById(id);
    if (!env) throw notFound('No such environment.');
    if (env.protected && !confirmed) throw conflict(PRODUCTION_CONFIRM);
  }

  private record(type: string, targetId: string) {
    const ctx = requireWorkspace();
    this.audit.record({
      type,
      targetId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
  }
}

function assertCron(cron: string, timezone: string) {
  const problem = cronProblem(cron, timezone);
  if (problem) throw badRequest(problem);
}
