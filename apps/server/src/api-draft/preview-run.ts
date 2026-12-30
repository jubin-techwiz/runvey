import {
  type ApiDraftCall,
  PRODUCTION_CONFIRM,
  type PreviewCallResult,
  type PreviewRunRequest,
  type PreviewRunResult,
  type RunStep,
} from '@runvey/contracts';
import { conflict } from '../errors.ts';
import { maskStep } from '../execution/mask-step.ts';
import type { RequestRunner } from '../execution/request-runner.ts';
import { createRunBudget } from '../execution/run-budget.ts';
import { createRunContext } from '../execution/run-context.ts';
import type { StepIo } from '../execution/step-registry.ts';
import { runApiStep } from '../execution/steps/api-step.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import { REDACTED } from '../security/redact.ts';
import { MASK } from '../security/secret-fields.ts';
import type { EnvironmentService } from '../services/environment-service.ts';
import { isSecretName } from './secrets.ts';
import { callToStep } from './to-steps.ts';

// Tries a draft's selected calls in order with the API step runner (variables, the secrets policy,
// checks, extracts), passing extracted values along, and stores nothing: no run, no workflow. Only
// GET calls are sent unless data changes are confirmed, which is decided before the first request.
// What comes back is masked of every secret the preview used.

const TEMPLATE = /\{\{\s*([\w.-]+)\s*\}\}/g;
const NOT_SENT = 'Nothing was sent: give every secret a value first.';
const CHANGES_DATA = 'Changes data: sent only when you confirm.';

const referenced = (c: ApiDraftCall) =>
  [...JSON.stringify([c.path, c.queryParams, c.headers, c.body ?? null]).matchAll(TEMPLATE)].map(
    (m) => m[1] ?? '',
  );
const hasHeader = (headers: Record<string, string> | undefined, name: string) =>
  Object.keys(headers ?? {}).some((h) => h.toLowerCase() === name);

export class PreviewRunner {
  private readonly runner: RequestRunner;
  private readonly environments: EnvironmentService;

  constructor(deps: { runner: RequestRunner; environments: EnvironmentService }) {
    this.runner = deps.runner;
    this.environments = deps.environments;
  }

  async run(
    userId: string,
    input: PreviewRunRequest,
    signal: AbortSignal,
  ): Promise<PreviewRunResult> {
    const environmentId =
      input.environmentId === undefined
        ? await this.environments.selected(userId)
        : input.environmentId;
    const env: EnvironmentRow | undefined = environmentId
      ? await this.environments.forUse(environmentId)
      : undefined;
    if (env?.protected && !input.confirmProduction) throw conflict(PRODUCTION_CONFIRM);

    const calls = input.draft.calls.filter((c) => c.include);
    const sendAll = input.confirmedMutating === true;
    const willRun = (c: ApiDraftCall) => sendAll || c.method === 'GET';

    // The web app only ever sees an environment's secret as ***: sent back, it must not replace
    // the real value.
    const values = Object.entries(input.values).filter(
      ([, v]) => v !== '' && v !== MASK && v !== REDACTED,
    );
    const secretNames = new Set([
      ...input.draft.variables.filter((v) => v.secret).map((v) => v.name),
      ...calls.flatMap((c) => c.secretRefs),
    ]);
    const ctx = createRunContext({
      env,
      workflowVars: input.draft.variables.filter((v) => !v.secret && v.value !== ''),
    });
    for (const [name, value] of values) ctx.assign(name, value, secretNames.has(name));

    // A secret nobody gave a value would go out empty: say so before anything is sent.
    const has = (name: string) =>
      Object.hasOwn(ctx.vars, name) ||
      (env?.variables ?? []).some((v) => v.name === name && v.value !== '');
    const provided = new Set<string>();
    const missing = new Set<string>();
    for (const c of calls) {
      if (!willRun(c)) continue;
      for (const name of referenced(c))
        if (secretNames.has(name) && !has(name) && !provided.has(name)) missing.add(name);
      for (const x of c.extracts) provided.add(x.variable);
    }
    if (missing.size) {
      return {
        results: calls.map((c) => ({ callId: c.id, state: 'not-run', reason: NOT_SENT })),
        missingSecrets: [...missing],
      };
    }

    const io: StepIo = {
      emit() {},
      signal,
      budget: createRunBudget({ maxSteps: calls.length + 1, maxDepth: 1, maxSeconds: 300 }),
      path: [],
      registry: new Map(),
    };
    const results: PreviewCallResult[] = [];
    const stateOf = new Map<string, PreviewCallResult['state']>();
    const nameOf = new Map(calls.map((c) => [c.id, c.name]));
    for (const [i, c] of calls.entries()) {
      const settle = (result: Omit<PreviewCallResult, 'callId'>) => {
        stateOf.set(c.id, result.state);
        results.push({ callId: c.id, ...result });
      };
      if (!willRun(c)) {
        settle({ state: 'not-run', reason: CHANGES_DATA });
        continue;
      }
      const blocker = c.dependsOn.find((id) => nameOf.has(id) && stateOf.get(id) !== 'passed');
      if (blocker) {
        const ran = stateOf.get(blocker);
        const why = ran === 'not-run' || ran === 'waiting' ? 'did not run' : 'did not pass';
        settle({ state: 'waiting', reason: `Needs "${nameOf.get(blocker)}", which ${why}.` });
        continue;
      }
      if (signal.aborted) {
        settle({ state: 'not-run', reason: 'Cancelled.' });
        continue;
      }
      // With no environment, a call on the primary host goes to the host it was recorded on.
      const path = !env && c.path.startsWith('/') ? `${c.host}${c.path}` : c.path;
      const step = callToStep({ ...c, path });
      if (step.type !== 'api') continue;
      const outcome = await runApiStep(
        { id: c.id, name: c.name, type: 'api' },
        {
          apiId: null,
          request: step.request,
          assertions: step.assertions,
          extracts: step.extracts,
        },
        ctx,
        io,
        i,
        this.runner,
      );
      for (const [name, value] of Object.entries(outcome.extracted)) {
        // A token is a secret from here on: masked, and sent only to the environment's hosts.
        ctx.assign(name, value, isSecretName(name) || ctx.known.mask(value) !== value);
      }
      const shown: RunStep = maskStep(outcome.step, ctx.known);
      const code = outcome.step.response?.status ?? 0;
      const sendsCredentials =
        hasHeader(c.headers, 'authorization') ||
        hasHeader(c.headers, 'cookie') ||
        hasHeader(env?.defaultHeaders, 'authorization');
      settle({
        state: shown.status === 'passed' ? 'passed' : shown.status === 'error' ? 'error' : 'failed',
        step: shown,
        ...((code === 401 || code === 403) && !sendsCredentials ? { hint: 'needs-login' } : {}),
      });
    }
    // Every result, masked once more with every secret the preview came to know.
    return ctx.known.mask({ results, missingSecrets: [] });
  }
}
