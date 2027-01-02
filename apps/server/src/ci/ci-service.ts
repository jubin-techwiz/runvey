import {
  type CiTargets,
  MAX_WAITING_CI_RUNS,
  PRODUCTION_CONFIRM,
  type RunSummary,
  type StartCiRunRequest,
  type TestKind,
} from '@runvey/contracts';
import type { Logger } from 'pino';
import type { TokenPrincipal } from '../auth/api-tokens.ts';
import { runInWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, HttpError, notFound } from '../errors.ts';
import type { RunEventHub } from '../execution/run-events.ts';
import type { RunService } from '../execution/run-service.ts';
import { EnvironmentRepository } from '../repositories/environment-repository.ts';
import { RunRepository, type RunRow } from '../repositories/run-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import {
  SuiteRepository,
  TestCaseRepository,
  WorkflowRepository,
} from '../repositories/test-repositories.ts';
import type { Keyring } from '../security/encryption.ts';
import { toJUnit } from './junit.ts';

// Ruling R6: CI keeps this many runs per workspace, plus failed ones for KEEP_FAILED_DAYS.
export const CI_KEEP_RUNS = 200;
const KEEP_FAILED_DAYS = 30;
const ACTIVE = new Set(['queued', 'running']);
const CI_ACTOR = { kind: 'system' as const, name: 'CI retention' };

type Target = { kind: TestKind; id: string; name: string; environmentId: string | null };
type Env = { id: string; name: string; protected: boolean };

const norm = (s: string) => s.trim().toLowerCase();
const quoted = (s: string) => `“${s.trim().slice(0, 80)}”`;

// What a pipeline does: find a test and an environment by id or name, start a run as the token,
// wait for it, and read its result or JUnit. Only CI's own runs are visible here.
export class CiService {
  private readonly runs: RunService;
  private readonly runRepo: RunRepository;
  private readonly hub: RunEventHub;
  private readonly environments: EnvironmentRepository;
  private readonly testCases: TestCaseRepository;
  private readonly workflows: WorkflowRepository;
  private readonly suites: SuiteRepository;
  private readonly keepRuns: number;
  private readonly logger: Logger | undefined;

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    runs: RunService;
    hub: RunEventHub;
    keepRuns?: number;
    logger?: Logger;
  }) {
    this.runs = deps.runs;
    this.runRepo = new RunRepository(deps.db);
    this.hub = deps.hub;
    this.environments = new EnvironmentRepository(deps.db, new SecretCodec(deps.keyring));
    this.testCases = new TestCaseRepository(deps.db);
    this.workflows = new WorkflowRepository(deps.db);
    this.suites = new SuiteRepository(deps.db);
    this.keepRuns = deps.keepRuns ?? CI_KEEP_RUNS;
    this.logger = deps.logger;
  }

  async targets(): Promise<CiTargets> {
    const [targets, environments] = await Promise.all([this.allTargets(), this.allEnvironments()]);
    return {
      targets: targets.map(({ kind, id, name }) => ({ kind, id, name })),
      environments,
    };
  }

  async start(
    input: StartCiRunRequest,
    by: { token?: TokenPrincipal | undefined; userId?: string | undefined },
  ): Promise<RunSummary> {
    const target = await this.resolveTarget(input.target);
    const explicit = input.environment
      ? await this.resolveEnvironment(input.environment)
      : undefined;
    const envId = explicit?.id ?? target.environmentId;
    const env =
      explicit ?? (envId ? (await this.allEnvironments()).find((e) => e.id === envId) : undefined);
    if (env?.protected && !by.token?.allowProduction) throw conflict(PRODUCTION_CONFIRM);
    if ((await this.runRepo.waitingCount('ci')) >= MAX_WAITING_CI_RUNS) {
      throw new HttpError(
        429,
        'QUEUE_FULL',
        `${MAX_WAITING_CI_RUNS} CI runs are already waiting in this workspace. Try again when some have finished.`,
      );
    }
    const { created } = await this.runs.startUnattended({
      target: { kind: target.kind, id: target.id },
      environmentId: explicit?.id ?? null,
      trigger: { type: 'ci', refId: by.token?.id ?? null, name: by.token?.name ?? null },
      startedBy: by.userId ?? null,
    });
    return created;
  }

  // The run now, or once it finishes, whichever comes first within `waitSeconds`.
  async get(id: string, waitSeconds: number, signal?: AbortSignal): Promise<RunSummary> {
    const run = await this.require(id);
    if (waitSeconds <= 0 || !ACTIVE.has(run.status)) return run;
    await this.untilFinished(id, waitSeconds * 1000, signal);
    return this.require(id);
  }

  async junit(id: string): Promise<string> {
    const run = await this.require(id);
    if (ACTIVE.has(run.status)) throw conflict("The run hasn't finished yet.");
    return toJUnit(await this.runs.get(id));
  }

  async cancel(id: string): Promise<RunSummary> {
    await this.require(id);
    await this.runs.cancel(id);
    return this.require(id);
  }

  // RunService's onFinished: keeps CI's runs within their retention (Ruling R6).
  runFinished(run: RunRow): void {
    if (run.trigger !== 'ci' || run.parentRunId) return;
    runInWorkspace({ workspaceId: run.workspaceId, role: 'owner', actor: CI_ACTOR }, () =>
      this.runs.pruneOrigin('ci', null, {
        keepRuns: this.keepRuns,
        keepFailedDays: KEEP_FAILED_DAYS,
      }),
    ).catch((err: unknown) =>
      this.logger?.warn({ err, runId: run.id }, "could not prune CI's runs"),
    );
  }

  private async require(id: string): Promise<RunSummary> {
    const run = await this.runs.summary(id).catch((err: unknown) => {
      if (err instanceof HttpError && err.status === 404) return undefined;
      throw err;
    });
    if (run?.trigger.type !== 'ci' || run.parentRunId) throw notFound('No such CI run.');
    return run;
  }

  private untilFinished(runId: string, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      let over = false;
      let unsubscribe: (() => void) | undefined;
      const done = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        unsubscribe?.();
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
      // Replays what this run already sent, so a finish just before subscribing isn't missed.
      const off = this.hub.subscribe(runId, 0, (_id, event) => {
        if (event.type === 'run-complete') done();
      });
      if (over) off();
      else unsubscribe = off;
    });
  }

  private async allTargets(): Promise<Target[]> {
    const [cases, flows, suites] = await Promise.all([
      this.testCases.findAll(),
      this.workflows.findAll(),
      this.suites.findAll(),
    ]);
    return [
      ...cases.map((r) => ({
        kind: 'test-case' as const,
        id: r.id,
        name: r.name,
        environmentId: r.environmentId,
      })),
      ...flows.map((r) => ({
        kind: 'workflow' as const,
        id: r.id,
        name: r.name,
        environmentId: r.environmentId,
      })),
      ...suites.map((r) => ({
        kind: 'suite' as const,
        id: r.id,
        name: r.name,
        environmentId: null,
      })),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }

  private async allEnvironments(): Promise<Env[]> {
    const rows = await this.environments.findAll();
    return rows
      .map((r) => ({ id: r.id, name: r.name, protected: r.protected }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async resolveTarget(ref: StartCiRunRequest['target']): Promise<Target> {
    const all = (await this.allTargets()).filter((t) => !ref.kind || t.kind === ref.kind);
    return pick(all, ref, 'test');
  }

  private async resolveEnvironment(ref: { id?: string | undefined; name?: string | undefined }) {
    return pick(await this.allEnvironments(), ref, 'environment');
  }
}

// One item by id, else by name (case and surrounding spaces ignored). Unknown or ambiguous is 400.
function pick<T extends { id: string; name: string }>(
  items: T[],
  ref: { id?: string | undefined; name?: string | undefined },
  what: 'test' | 'environment',
): T {
  if (ref.id !== undefined) {
    const id = ref.id.trim();
    const found = items.find((i) => i.id === id);
    if (!found) throw badRequest(`No ${what} has the id ${quoted(id)}.`);
    return found;
  }
  const name = ref.name ?? '';
  const matches = items.filter((i) => norm(i.name) === norm(name));
  if (matches.length === 0) throw badRequest(`No ${what} is named ${quoted(name)}.`);
  if (matches.length > 1) {
    throw badRequest(
      `More than one ${what} is named ${quoted(name)}: ${matches.map((m) => m.id).join(', ')}. Use its id.`,
    );
  }
  return matches[0] as T;
}
