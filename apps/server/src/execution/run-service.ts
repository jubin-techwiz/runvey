import type {
  BrowserPacing,
  ResumeInfo,
  ResumeRunRequest,
  Run,
  RunEvent,
  RunList,
  RunListQuery,
  RunStep,
  RunSummary,
  RunTrigger,
  StartedRun,
  StartRunRequest,
  SuiteMember,
  TestKind,
} from '@runvey/contracts';
import type { Logger } from 'pino';
import type { Capture, NetworkCaptures } from '../browser/network-captures.ts';
import type { RunSessions } from '../browser/run-sessions.ts';
import { discardScreenshots, type ScreenshotSink } from '../browser/screenshot-sink.ts';
import type { RunSettings } from '../config/env.ts';
import { asSystem, requireWorkspace, runInContext } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { conflict, notFound, unavailable } from '../errors.ts';
import type { RunLiveViews } from '../live/run-live-view.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import {
  type NewRunValues,
  RunRepository,
  type RunRow,
  type RunWithSteps,
} from '../repositories/run-repository.ts';
import {
  SuiteRepository,
  type SuiteRow,
  TestCaseRepository,
  type TestCaseRow,
  WorkflowRepository,
  type WorkflowRow,
} from '../repositories/test-repositories.ts';
import type { Keyring } from '../security/encryption.ts';
import type { NetGuard } from '../security/net-guard.ts';
import type { EnvironmentService } from '../services/environment-service.ts';
import { PRODUCTION_CONFIRM } from '../services/try-service.ts';
import { type ResumeAt, type ReusedFrom, runSequence, runTestCase } from './executor.ts';
import type { RequestFileReader } from './multipart.ts';
import { RequestRunner } from './request-runner.ts';
import { retentionBudget, selectRunsToDrop } from './retention.ts';
import { createRunBudget } from './run-budget.ts';
import { createRunContext, type ResumeState } from './run-context.ts';
import { type RunEnvironmentChoice, resolveRunEnvironment } from './run-environment.ts';
import { RunQueue } from './run-queue.ts';
import { storageLimit } from './run-storage.ts';
import { createStepRegistry, type StepIo, type StepRegistry } from './step-registry.ts';

// Where live run events go: RunEventHub (run-events.ts).
export type RunEvents = {
  publish(runId: string, workspaceId: string, event: RunEvent): unknown;
  // No more events for this run.
  complete(runId: string): void;
};
export const noRunEvents: RunEvents = { publish() {}, complete() {} };

export const DELETED_MEMBER = 'This test was deleted.';
export const ENVIRONMENT_GONE = 'The environment this run used was deleted before it started.';
export const TARGET_GONE = 'The test this run was set up for was deleted.';
export const UNATTENDED_ENVIRONMENT_GONE =
  'The environment this run was set up for was deleted. Choose another one.';
const MANUAL: RunTrigger = { type: 'manual', refId: null, name: null };

// A run started by a schedule or a CI token, in the current workspace.
export type UnattendedRun = {
  target: { kind: TestKind; id: string };
  environmentId: string | null;
  trigger: { type: 'schedule' | 'ci'; refId: string | null; name: string | null };
  // The person who pressed Run now, when someone did.
  startedBy?: string | null;
};
export const RUN_BROKE = 'Runvey could not finish this run. The server log has the details.';
const FAILURE_CHARS = 300;
const ACTIVE = new Set(['queued', 'running']);

type Target =
  | { kind: 'test-case'; row: TestCaseRow }
  | { kind: 'workflow'; row: WorkflowRow }
  | { kind: 'suite'; row: SuiteRow };
type SingleTarget = Exclude<Target, { kind: 'suite' }>;
type RunCounts = RunSummary['counts'];
type RunFailure = NonNullable<RunSummary['failure']>;
type Outcome = { status: RunRow['status']; counts: RunCounts; failure: RunFailure | null };
type ResumeFields = {
  resumeState: string | null;
  resumeStepId: string;
  resumeStepIndex: number;
};
// The most a resume snapshot holds, as JSON.
export const MAX_RESUME_BYTES = 1024 * 1024;
// resume_step_id when the snapshot was too large to keep.
export const TOO_LARGE = 'too-large';

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const cut = (s: string) => (s.length > FAILURE_CHARS ? `${s.slice(0, FAILURE_CHARS - 1)}…` : s);
const broke = (s: RunStep) => s.status === 'failed' || s.status === 'error';

export function toRunSummary(row: RunRow): RunSummary {
  return {
    id: row.id,
    kind: row.kind,
    refId: row.refId,
    refName: row.refName,
    runNumber: row.runNumber,
    status: row.status,
    trigger: { type: row.trigger, refId: row.triggerRefId, name: row.triggerName },
    environment: row.environment ?? null,
    environmentSource: row.environmentSource,
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    durationMs: row.durationMs,
    counts: row.counts,
    failure: row.failure ?? null,
    parentRunId: row.parentRunId,
    startedBy: row.startedBy ? { id: row.startedBy, name: row.startedByName ?? '' } : null,
    alerts: row.alerts ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

// Why a step didn't pass, in one line: its error, else its first failed assertion, else what
// broke inside the workflow it ran.
export function reasonOf(step: RunStep): string {
  const assertion = step.assertions.find((a) => !a.passed);
  const child = step.children.find(broke);
  return (
    step.error ??
    assertion?.detail ??
    assertion?.name ??
    (child ? reasonOf(child) : 'This step did not pass.')
  );
}

function outcomeOf(steps: RunStep[], cancelled: boolean): Outcome {
  const counted = steps.filter((s) => !s.disabled);
  const counts = {
    total: counted.length,
    passed: counted.filter((s) => s.status === 'passed').length,
    failed: counted.filter(broke).length,
    skipped: counted.filter((s) => s.status === 'skipped').length,
  };
  const first = steps.find(broke);
  const failure = first
    ? { stepIndex: first.index, stepName: first.name, message: cut(reasonOf(first)) }
    : null;
  const status = cancelled ? 'cancelled' : counts.failed > 0 ? 'failed' : 'passed';
  return { status, counts, failure };
}

// At start-up, before Runvey listens: runs a stopped server left queued or running.
export function recoverInterruptedRuns(db: Db): Promise<number> {
  return asSystem('mark runs interrupted by a restart', () =>
    new RunRepository(db).markInterrupted(),
  );
}

// What the person starting a run chose besides its target and environment.
// A resumed run starts at startAt with the failed run's extracted values.
type ResumeInputs = {
  startAt: number;
  reused: ReusedFrom;
  extracted: Record<string, string>;
  secretNames: string[];
};
type RunInputs = {
  variables: Record<string, string>;
  browserPacing?: BrowserPacing | undefined;
  resume?: ResumeInputs;
};

// Why a failed workflow run can't be re-run from its failed step, in the order they're checked.
export const RESUME_REFUSED = {
  notFailedWorkflow: 'Only a failed workflow run can be re-run from its failed step.',
  keptNothing: 'This run kept nothing to resume from. Re-run the whole workflow.',
  onlyContinued:
    'Every step that failed is set to continue on failure, so no step stopped the run. Re-run the whole workflow.',
  tooLarge: ' Its values were larger than 1 MB.',
  stepRemoved: 'The failed step was removed from the workflow. Re-run the whole workflow.',
  stepsChanged: (n: number) =>
    `Steps before step ${n} changed since that run. Re-run the whole workflow.`,
  afterBrowser: (n: number) =>
    `Step ${n} comes after a browser step, whose page and sign-in can't be restored. Re-run the whole workflow.`,
  environmentGone:
    'The environment this run used was deleted. Re-run the whole workflow on another one.',
} as const;

type ResumePlan =
  { reason: string } | { workflow: WorkflowRow; index: number; env: EnvironmentRow | undefined };

// Starts runs (a queued row first, so the caller can follow it at once), executes them in the
// background through the queue, stores each step masked as it completes, and cancels them.
export class RunService {
  private readonly runs: RunRepository;
  // Encrypts the resume snapshot of a failed workflow run.
  private readonly keyring: Keyring;
  private readonly testCases: TestCaseRepository;
  private readonly workflows: WorkflowRepository;
  private readonly suites: SuiteRepository;
  private readonly environments: EnvironmentService;
  private readonly registry: StepRegistry;
  private readonly queue: RunQueue;
  private readonly settings: RunSettings;
  private readonly events: RunEvents;
  private readonly logger: Logger | undefined;
  private readonly browsers: RunSessions | undefined;
  private readonly screenshots: ScreenshotSink | undefined;
  private readonly live: RunLiveViews | undefined;
  private readonly captures: NetworkCaptures | undefined;
  // Called when a run's job is over, for capture().
  private readonly finished = new Map<string, () => void>();
  // Called once a top-level run's final status is written (the scheduler counts failures).
  private readonly onFinished: ((run: RunRow) => void) | undefined;

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    guard: NetGuard;
    environments: EnvironmentService;
    settings: RunSettings;
    events?: RunEvents;
    // Browser contexts for runs with browser steps; each closes when its run ends.
    browsers?: RunSessions;
    // Where browser steps' screenshots go, and are deleted from with their run.
    screenshots?: ScreenshotSink;
    screenshotsPerStep?: number;
    browserTimeoutMs?: number;
    // The runs' live views; each ends with its run.
    live?: RunLiveViews;
    // Runs capturing their browser calls for an API draft.
    captures?: NetworkCaptures;
    // Uploaded files that API steps send as multipart form data.
    files?: RequestFileReader;
    logger?: Logger;
    // Called once a top-level run's final status is written. Errors are logged, never thrown.
    onFinished?: (run: RunRow) => void;
  }) {
    this.onFinished = deps.onFinished;
    this.runs = new RunRepository(deps.db);
    this.keyring = deps.keyring;
    this.testCases = new TestCaseRepository(deps.db);
    this.workflows = new WorkflowRepository(deps.db);
    this.suites = new SuiteRepository(deps.db);
    this.environments = deps.environments;
    this.settings = deps.settings;
    this.events = deps.events ?? noRunEvents;
    this.logger = deps.logger;
    this.browsers = deps.browsers;
    this.screenshots = deps.screenshots;
    this.live = deps.live;
    this.captures = deps.captures;
    this.registry = createStepRegistry({
      runner: new RequestRunner(deps),
      loadWorkflow: async (id) => (await this.workflows.findByIds([id]))[0],
      ...(deps.browsers
        ? {
            browser: {
              sessions: deps.browsers,
              screenshots: deps.screenshots ?? discardScreenshots,
              timeoutMs: deps.browserTimeoutMs ?? 30_000,
              ...(deps.screenshotsPerStep ? { screenshotsPerStep: deps.screenshotsPerStep } : {}),
              ...(deps.screenshots?.limit ? { screenshotsPerRun: deps.screenshots.limit } : {}),
              ...(deps.live ? { live: deps.live } : {}),
              ...(deps.captures ? { captures: deps.captures } : {}),
            },
          }
        : {}),
    });
    this.queue = new RunQueue(deps.settings.maxConcurrent, (err, runId) =>
      this.logger?.error({ err, runId }, 'run job failed'),
    );
  }

  async start(userId: string, input: StartRunRequest, requestId?: string): Promise<StartedRun> {
    return this.launch(userId, input, requestId, false);
  }

  // Runs a workflow as a normal run that also captures every call its browser makes (up to a
  // recording's limit), and answers when the run is over with the run and what it captured.
  async capture(
    userId: string,
    input: StartRunRequest,
    requestId?: string,
  ): Promise<{ run: RunSummary; capture: Capture }> {
    if (!this.captures) throw unavailable('Browser steps are not available on this server.');
    let over: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      over = resolve;
    });
    const { runId } = await this.launch(userId, input, requestId, true, over);
    await done;
    return {
      run: await this.summary(runId),
      capture: this.captures.take(runId) ?? { steps: [], droppedApi: 0 },
    };
  }

  private async launch(
    userId: string,
    input: StartRunRequest,
    requestId: string | undefined,
    capture: boolean,
    onFinished?: () => void,
  ): Promise<StartedRun> {
    const target = await this.target(input.target.kind, input.target.id);
    if (!target) throw notFound('No such test.');
    const choice = await resolveRunEnvironment(this.environments, {
      explicit: input.environmentId,
      item: target.kind === 'suite' ? null : target.row.environmentId,
      userId,
    });
    if (choice.env?.protected && !input.confirmProduction) throw conflict(PRODUCTION_CONFIRM);

    const run = await this.createRun(target, choice, userId, null);
    if (capture) this.captures?.begin(run.id);
    if (onFinished) this.finished.set(run.id, onFinished);
    const ctx = requireWorkspace('Runs');
    const variables = input.variables ?? {};
    this.queue.enqueue(run.id, (signal) =>
      runInContext(ctx, () =>
        this.execute(
          run,
          target,
          choice.env?.id ?? null,
          { variables, browserPacing: input.browserPacing },
          signal,
          requestId,
        ),
      ),
    );
    return { runId: run.id };
  }

  async cancel(id: string): Promise<void> {
    const row = await this.runs.find(id);
    if (!row) throw notFound('No such run.');
    if (!ACTIVE.has(row.status)) throw conflict('This run has already finished.');
    // A suite's member runs inside the suite's job: cancelling it cancels the suite.
    const where = this.queue.cancel(row.parentRunId ?? row.id);
    if (where === 'running') return;
    // Never started (or no job here any more): it ends now.
    const ended = await this.runs.endIfActive(id, { status: 'cancelled', finishedAt: new Date() });
    if (!ended) return; // it finished meanwhile, and its own completion was already sent
    this.emit(ended, { type: 'run-complete', run: toRunSummary(ended) });
    this.events.complete(id);
    this.notifyFinished(ended);
    // Its job never runs, so whoever waits for it (a capture run) is told here.
    const done = this.finished.get(ended.id);
    this.finished.delete(ended.id);
    if (typeof done === 'function') done();
  }

  async get(id: string): Promise<Run> {
    const run = await this.runs.get(id);
    if (!run) throw notFound('No such run.');
    return {
      ...toRunSummary(run),
      steps: run.steps as RunStep[],
      children: run.children.map(toRunSummary),
      resume: await this.resumeInfo(run),
      resumedFrom: run.resumedFrom ?? null,
    };
  }

  // Null unless the run is a failed workflow run.
  async resumeInfo(run: RunWithSteps): Promise<ResumeInfo | null> {
    if (run.kind !== 'workflow' || run.status !== 'failed') return null;
    const plan = await this.planResume(run);
    if ('reason' in plan) return { available: false, reason: plan.reason };
    const step = plan.workflow.steps[plan.index];
    return { available: true, stepIndex: plan.index, stepName: step?.name ?? '' };
  }

  // A new run of the workflow's current definition on the failed run's environment, starting at
  // the failed step (found by id) with the values the steps before it extracted. Ruling P3.
  async resume(userId: string, runId: string, input: ResumeRunRequest): Promise<StartedRun> {
    const failed = await this.runs.get(runId);
    if (!failed) throw notFound('No such run.');
    if (failed.kind !== 'workflow' || failed.status !== 'failed')
      throw conflict(RESUME_REFUSED.notFailedWorkflow);
    const plan = await this.planResume(failed);
    if ('reason' in plan) throw conflict(plan.reason);
    if (plan.env?.protected && !input.confirmProduction) throw conflict(PRODUCTION_CONFIRM);
    let state: ResumeState;
    try {
      state = JSON.parse(
        this.keyring.decrypt(failed.resumeState ?? '', `run:${failed.id}:resume`),
      ) as ResumeState;
    } catch {
      throw conflict(RESUME_REFUSED.keptNothing);
    }
    const target: SingleTarget = { kind: 'workflow', row: plan.workflow };
    const reused = { runId: failed.id, runNumber: failed.runNumber };
    const choice = { ...(plan.env ? { env: plan.env } : {}), source: failed.environmentSource };
    const run = await this.createRun(target, choice, userId, null, {
      ...reused,
      stepIndex: plan.index,
    });
    const ctx = requireWorkspace('Runs');
    const resume = {
      startAt: plan.index,
      reused,
      extracted: state.extracted,
      secretNames: state.secretNames,
    };
    this.queue.enqueue(run.id, (signal) =>
      runInContext(ctx, () =>
        this.execute(
          run,
          target,
          plan.env?.id ?? null,
          { variables: state.runtime, resume },
          signal,
          undefined,
        ),
      ),
    );
    return { runId: run.id };
  }

  private async planResume(run: RunWithSteps): Promise<ResumePlan> {
    const workflow = (await this.workflows.findByIds([run.refId]))[0];
    const soft = new Set(workflow?.steps.filter((s) => s.continueOnFailure).map((s) => s.id));
    const continues = (id: string | null) => id !== null && soft.has(id);
    if (!run.resumeStepId || !run.resumeState) {
      const failed = (run.steps as RunStep[]).filter(
        (s) => s.status === 'failed' || s.status === 'error',
      );
      if (!run.resumeStepId && failed.length > 0 && failed.every((s) => continues(s.stepId)))
        return { reason: RESUME_REFUSED.onlyContinued };
      const large = run.resumeStepId === TOO_LARGE ? RESUME_REFUSED.tooLarge : '';
      return { reason: `${RESUME_REFUSED.keptNothing}${large}` };
    }
    const index = workflow?.steps.findIndex((s) => s.id === run.resumeStepId) ?? -1;
    if (!workflow || index < 0) return { reason: RESUME_REFUSED.stepRemoved };
    // Every step now before it must have passed in that run, been reused by it, or run and failed
    // while set to continue on failure. Steps that are off now don't run either way.
    const was = new Map(
      (run.steps as RunStep[]).map((s) => [
        s.stepId,
        s.status === 'passed' || !!s.reused || (s.status !== 'skipped' && continues(s.stepId)),
      ]),
    );
    const before = workflow.steps.slice(0, index).filter((s) => s.enabled);
    if (before.some((s) => !was.get(s.id)))
      return { reason: RESUME_REFUSED.stepsChanged(index + 1) };
    if (before.some((s) => s.type === 'browser'))
      return { reason: RESUME_REFUSED.afterBrowser(index + 1) };
    let env: EnvironmentRow | undefined;
    if (run.environment) {
      env = await this.environments.forUse(run.environment.id).catch(() => undefined);
      if (!env) return { reason: RESUME_REFUSED.environmentGone };
    }
    return { workflow, index, env };
  }

  async list(query: RunListQuery): Promise<RunList> {
    const { rows, total } = await this.runs.page(query);
    return { runs: rows.map(toRunSummary), total };
  }

  // Keeps one origin's runs within its retention (retention.ts), deleting the rest with their
  // member runs and screenshots, as delete() does.
  async pruneOrigin(
    type: 'schedule' | 'ci',
    refId: string | null,
    rules: { keepRuns: number; keepFailedDays: number },
  ): Promise<number> {
    const candidates = await this.runs.originRuns(type, refId);
    const doomed = selectRunsToDrop(
      candidates,
      { ...rules, budget: retentionBudget(this.settings.historyLimit) },
      new Date(),
    );
    const workspaceId = requireWorkspace('Runs').workspaceId;
    for (const id of doomed) {
      const deleted = await this.runs.deleteTree(id);
      await this.screenshots?.deleteRuns?.(workspaceId, deleted);
    }
    return doomed.length;
  }

  async delete(id: string): Promise<void> {
    const row = await this.runs.find(id);
    if (!row) throw notFound('No such run.');
    if (ACTIVE.has(row.status)) throw conflict('Cancel this run before deleting it.');
    const deleted = await this.runs.deleteTree(id);
    await this.screenshots?.deleteRuns?.(row.workspaceId, deleted);
  }

  private emit(run: { id: string; workspaceId: string }, event: RunEvent): void {
    this.events.publish(run.id, run.workspaceId, event);
  }

  // The run's summary, or 404 outside this workspace.
  async summary(id: string): Promise<RunSummary> {
    const row = await this.runs.find(id);
    if (!row) throw notFound('No such run.');
    return toRunSummary(row);
  }

  private async target(kind: TestKind, id: string): Promise<Target | undefined> {
    if (kind === 'test-case') {
      const row = (await this.testCases.findByIds([id]))[0];
      return row && { kind, row };
    }
    if (kind === 'workflow') {
      const row = (await this.workflows.findByIds([id]))[0];
      return row && { kind, row };
    }
    const row = (await this.suites.findByIds([id]))[0];
    return row && { kind, row };
  }

  private async createRun(
    target: Target,
    choice: RunEnvironmentChoice,
    userId: string | null,
    parentRunId: string | null,
    resumedFrom: RunRow['resumedFrom'] = null,
    trigger: RunTrigger = MANUAL,
  ): Promise<RunRow> {
    const env = choice.env;
    return this.runs.create({
      resumedFrom,
      kind: target.kind,
      refId: target.row.id,
      refName: target.row.name,
      runNumber: await this.runs.nextRunNumber(target.row.id),
      status: 'queued',
      environment: env ? { id: env.id, name: env.name, protected: env.protected } : null,
      environmentSource: choice.source,
      parentRunId,
      startedBy: userId,
      trigger: trigger.type,
      triggerRefId: trigger.refId,
      triggerName: trigger.name,
    });
  }

  // A run nobody chose an environment for at that moment: a schedule or a CI pipeline. It runs on
  // the environment it names, else the target's own, else none; never the one picked in the
  // header (Ruling R2). A target or environment that is gone gives an error run with the reason,
  // so the schedule's history shows what happened.
  // Answers the run as it was created (queued, or an error run), before its job can move it on.
  async startUnattended(input: UnattendedRun): Promise<StartedRun & { created: RunSummary }> {
    const trigger = {
      type: input.trigger.type,
      refId: input.trigger.refId,
      name: input.trigger.name,
    };
    const startedBy = input.startedBy ?? null;
    const target = await this.target(input.target.kind, input.target.id);
    if (!target) {
      return this.errorRun(input, trigger, startedBy, TARGET_GONE, {
        refName: 'A deleted test',
        environment: null,
        environmentSource: 'none',
      });
    }
    const envId =
      input.environmentId ?? (target.kind === 'suite' ? null : target.row.environmentId);
    const source = input.environmentId ? 'explicit' : envId ? 'item' : 'none';
    const env = envId ? await this.environments.forUse(envId).catch(() => undefined) : undefined;
    if (envId && !env) {
      return this.errorRun(input, trigger, startedBy, UNATTENDED_ENVIRONMENT_GONE, {
        refName: target.row.name,
        environment: null,
        environmentSource: source,
      });
    }
    const choice: RunEnvironmentChoice = env ? { env, source } : { source };
    const run = await this.createRun(target, choice, startedBy, null, null, trigger);
    const created = toRunSummary(run);
    const ctx = requireWorkspace('Runs');
    this.queue.enqueue(run.id, (signal) =>
      runInContext(ctx, () =>
        this.execute(run, target, env?.id ?? null, { variables: {} }, signal, undefined),
      ),
    );
    return { runId: run.id, created };
  }

  private async errorRun(
    input: UnattendedRun,
    trigger: RunTrigger,
    startedBy: string | null,
    message: string,
    fields: Pick<NewRunValues, 'refName' | 'environment' | 'environmentSource'>,
  ): Promise<StartedRun & { created: RunSummary }> {
    const now = new Date();
    const run = await this.runs.create({
      ...fields,
      kind: input.target.kind,
      refId: input.target.id,
      runNumber: await this.runs.nextRunNumber(input.target.id),
      status: 'error',
      startedBy,
      startedAt: now,
      finishedAt: now,
      durationMs: 0,
      failure: { stepIndex: -1, stepName: '', message },
      trigger: trigger.type,
      triggerRefId: trigger.refId,
      triggerName: trigger.name,
    });
    const created = toRunSummary(run);
    this.emit(run, { type: 'run-complete', run: created });
    this.events.complete(run.id);
    this.notifyFinished(run);
    return { runId: run.id, created };
  }

  // Tells the owner of onFinished (the scheduler) that a run is over. Never throws.
  private notifyFinished(run: RunRow): void {
    if (!this.onFinished || run.parentRunId) return;
    try {
      this.onFinished(run);
    } catch (err) {
      this.logger?.error({ err, runId: run.id }, 'a finished-run listener failed');
    }
  }

  // The job: everything after the run row exists. Never throws; a run that breaks ends `error`.
  private async execute(
    run: RunRow,
    target: Target,
    environmentId: string | null,
    inputs: RunInputs,
    signal: AbortSignal,
    requestId: string | undefined,
  ): Promise<void> {
    const started = new Date();
    try {
      const env = environmentId
        ? await this.environments.forUse(environmentId).catch(() => undefined)
        : undefined;
      if (environmentId && !env) {
        const failure = { stepIndex: -1, stepName: '', message: ENVIRONMENT_GONE };
        await this.finish(run.id, started, { status: 'error', counts: run.counts, failure });
      } else if (target.kind === 'suite') {
        await this.executeSuite(run, target.row, env, inputs, signal);
      } else {
        await this.executeOne(run, target, env, inputs, signal);
      }
    } catch (err) {
      this.logger?.error({ err, runId: run.id, requestId }, 'run failed');
      const failure = { stepIndex: -1, stepName: '', message: RUN_BROKE };
      await this.finish(run.id, started, { status: 'error', counts: run.counts, failure }).catch(
        (e: unknown) => this.logger?.error({ err: e, runId: run.id }, 'could not record a run'),
      );
    } finally {
      await this.closeBrowser(run.id);
      this.events.complete(run.id);
      this.live?.end(run.id);
      const final = await this.runs.find(run.id).catch(() => undefined);
      if (final && !ACTIVE.has(final.status)) this.notifyFinished(final);
      this.finished.get(run.id)?.();
      this.finished.delete(run.id);
      await this.runs
        .prune(this.settings.historyLimit)
        .then((deleted) => this.screenshots?.deleteRuns?.(run.workspaceId, deleted))
        .catch((err: unknown) => this.logger?.warn({ err }, 'could not prune run history'));
    }
  }

  private async begin(id: string): Promise<Date> {
    const startedAt = new Date();
    const row = await this.runs.setStatus(id, { status: 'running', startedAt });
    if (row) this.emit(row, { type: 'run-start', run: toRunSummary(row) });
    return startedAt;
  }

  private async finish(id: string, startedAt: Date, outcome: Outcome): Promise<RunRow | undefined> {
    const finishedAt = new Date();
    const row = await this.runs.setStatus(id, {
      ...outcome,
      finishedAt,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
    });
    if (row) this.emit(row, { type: 'run-complete', run: toRunSummary(row) });
    return row;
  }

  private async executeOne(
    run: RunRow,
    target: SingleTarget,
    env: EnvironmentRow | undefined,
    inputs: RunInputs,
    signal: AbortSignal,
  ): Promise<RunRow | undefined> {
    try {
      return await this.executeSteps(run, target, env, inputs, signal);
    } finally {
      // A suite's member runs each have their own browser context.
      await this.closeBrowser(run.id);
    }
  }

  // Also ends the run's live view; called again once the run is final, for a viewer who
  // arrived in between.
  private async closeBrowser(runId: string): Promise<void> {
    await this.browsers
      ?.release(runId)
      .catch((err: unknown) => this.logger?.warn({ err, runId }, 'could not close a browser'));
    this.live?.end(runId);
  }

  private async executeSteps(
    run: RunRow,
    target: SingleTarget,
    env: EnvironmentRow | undefined,
    inputs: RunInputs,
    signal: AbortSignal,
  ): Promise<RunRow | undefined> {
    const startedAt = await this.begin(run.id);
    const workflow = target.kind === 'workflow' ? target.row : undefined;
    const ctx = createRunContext({
      env,
      workflowVars: workflow?.variables ?? [],
      runtimeVars: inputs.variables,
      callers: workflow ? [{ id: workflow.id, name: workflow.name }] : [],
    });
    // Each top-level step is stored as soon as it completes, already masked. A write that fails
    // is kept, not left unhandled (that would stop the server), and ends the run as an error
    // once its steps are done.
    let writes = Promise.resolve();
    let writeFailed: unknown = null;
    const storage = storageLimit(this.settings.maxStoredBytes);
    // The time limit also ends a step that is still going (a browser step can run for hours):
    // at the deadline the run's signal aborts, with the limit's message as its reason.
    const budget = createRunBudget(this.settings);
    const limit = new AbortController();
    const timer = setTimeout(
      () => {
        budget.stopped ??= 'time';
        limit.abort(budget.stopMessage());
      },
      Math.max(0, budget.deadline - Date.now()),
    );
    timer.unref();
    const io: StepIo = {
      emit: (event) => {
        this.emit(run, event);
        if (event.type === 'step-complete' && event.path.length === 1) {
          const index = event.path[0] as number;
          const step = storage.fit(event.step);
          writes = writes
            .then(() => this.runs.putStep(run.id, index, step))
            .catch((err: unknown) => {
              writeFailed ??= err;
            });
        }
      },
      signal: AbortSignal.any([signal, limit.signal]),
      budget,
      path: [],
      registry: this.registry,
      runId: run.id,
      workspaceId: run.workspaceId,
      browserPacing: inputs.browserPacing,
    };
    let steps: RunStep[];
    let resumeAt: ResumeAt | undefined;
    try {
      if (target.kind === 'test-case') steps = [await runTestCase(target.row, ctx, io)];
      else {
        const resume = inputs.resume;
        for (const [name, value] of Object.entries(resume?.extracted ?? {}))
          ctx.assign(name, value, resume?.secretNames.includes(name) ?? false);
        const opts = resume ? { startAt: resume.startAt, reused: resume.reused } : {};
        ({ steps, resumeAt } = await runSequence(target.row.steps, ctx, io, opts));
      }
    } finally {
      clearTimeout(timer);
    }
    await writes;
    if (writeFailed) throw writeFailed;
    for (const step of steps.filter((s) => s.status === 'skipped')) {
      await this.runs.putStep(run.id, step.index, step);
    }
    // Closed before the run reads as finished, so a finished run never holds a browser.
    await this.closeBrowser(run.id);
    const outcome = outcomeOf(steps, signal.aborted);
    return this.finish(run.id, startedAt, {
      ...outcome,
      ...(outcome.status === 'failed' && resumeAt ? this.resumeFields(run.id, resumeAt) : {}),
    });
  }

  // What a failed workflow run keeps to be continued from its failed step. Over 1 MiB it keeps
  // nothing but the reason.
  private resumeFields(runId: string, at: ResumeAt): ResumeFields {
    const json = JSON.stringify(at.state);
    if (Buffer.byteLength(json) > MAX_RESUME_BYTES)
      return { resumeState: null, resumeStepId: TOO_LARGE, resumeStepIndex: at.stepIndex };
    return {
      resumeState: this.keyring.encrypt(json, `run:${runId}:resume`),
      resumeStepId: at.stepId,
      resumeStepIndex: at.stepIndex,
    };
  }

  // Every member runs, in order, as a member run on the suite's environment.
  private async executeSuite(
    run: RunRow,
    suite: SuiteRow,
    env: EnvironmentRow | undefined,
    inputs: RunInputs,
    signal: AbortSignal,
  ): Promise<void> {
    const startedAt = await this.begin(run.id);
    const members: SuiteMember[] = suite.members;
    const counts = { total: members.length, passed: 0, failed: 0, skipped: 0 };
    let failure: RunFailure | null = null;
    for (const [index, member] of members.entries()) {
      if (signal.aborted) {
        counts.skipped += 1;
        continue;
      }
      const target = (await this.target(member.kind, member.id)) as SingleTarget | undefined;
      if (!target) {
        counts.failed += 1;
        failure ??= { stepIndex: index, stepName: 'A deleted test', message: DELETED_MEMBER };
        continue;
      }
      // Member runs carry the suite's trigger, so they read Scheduled or CI too.
      const child = await this.createRun(
        target,
        env ? { env, source: 'explicit' } : { source: 'explicit' },
        run.startedBy,
        run.id,
        null,
        { type: run.trigger, refId: run.triggerRefId, name: run.triggerName },
      );
      this.emit(run, { type: 'child-start', run: toRunSummary(child) });
      const done = await this.executeOne(child, target, env, inputs, signal);
      this.events.complete(child.id);
      if (!done) continue;
      this.emit(run, { type: 'child-complete', run: toRunSummary(done) });
      if (done.status === 'passed') counts.passed += 1;
      else if (done.status === 'cancelled') counts.skipped += 1;
      else {
        counts.failed += 1;
        failure ??= {
          stepIndex: index,
          stepName: done.refName,
          message: done.failure?.message ?? 'This test did not pass.',
        };
      }
    }
    const status = signal.aborted ? 'cancelled' : counts.failed > 0 ? 'failed' : 'passed';
    await this.finish(run.id, startedAt, { status, counts, failure });
  }
}
