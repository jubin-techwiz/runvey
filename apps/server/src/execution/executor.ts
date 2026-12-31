import type { Assertion, RequestSpec, RunStep, WorkflowStep } from '@runvey/contracts';
import { REDACTED } from '../security/redact.ts';
import { maskStep } from './mask-step.ts';
import { type Identity, newStep } from './new-step.ts';
import type { ResumeState, RunContext } from './run-context.ts';
import type { StepIo, StepOutcome } from './step-registry.ts';
import { type ApiStepHandler, runApiStep } from './steps/api-step.ts';

export const NOT_AVAILABLE = "This step type isn't available yet.";
export { newStep };

// Lets other requests (and the health check) run between steps, even when every step is in memory.
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

async function attempt(
  run: () => Promise<StepOutcome>,
  fallback: () => RunStep,
): Promise<StepOutcome> {
  try {
    return await run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { step: { ...fallback(), status: 'error', error: message }, extracted: {} };
  }
}

// Applies what a step produced to the context, then masks the step for storing and streaming.
function settle(outcome: StepOutcome, ctx: RunContext): RunStep {
  const secret = new Set(outcome.secret ?? []);
  for (const [name, value] of Object.entries(outcome.extracted)) {
    // A value that contains a secret this run used (an echoed token) is a secret too.
    ctx.assign(name, value, secret.has(name) || ctx.known.mask(value) !== value);
  }
  const masked = maskStep(outcome.step, ctx.known);
  const extracted = Object.fromEntries(
    Object.entries(masked.extracted).map(([k, v]) => [k, ctx.secretNames.has(k) ? REDACTED : v]),
  );
  return { ...masked, extracted };
}

const identity = (step: WorkflowStep): Identity => ({
  id: step.id,
  name: step.name,
  type: step.type,
});

// Where a failed top-level sequence can be continued: the step that stopped it, and the state
// from just before that step ran.
export type ResumeAt = { stepId: string; stepIndex: number; state: ResumeState };
export type SequenceResult = { steps: RunStep[]; resumeAt?: ResumeAt };
// The run a resumed run's earlier steps came from.
export type ReusedFrom = { runId: string; runNumber: number };
// A resume: start at this index; steps before it read skipped, reused from that run.
export type SequenceOptions = { startAt?: number; reused?: ReusedFrom };

// Runs steps in order. The first step that doesn't pass stops the sequence unless it continues on
// failure; a run that reached its budget stops regardless. Later enabled steps and steps that are
// off read skipped (only the latter are `disabled`, and they aren't counted).
export async function runSequence(
  steps: WorkflowStep[],
  ctx: RunContext,
  io: StepIo,
  opts: SequenceOptions = {},
): Promise<SequenceResult> {
  const total = steps.filter((s) => s.enabled).length;
  const startAt = opts.startAt ?? 0;
  const out: RunStep[] = [];
  const topLevel = io.path.length === 0;
  let resumeAt: ResumeAt | undefined;
  let stop = false;
  for (const [index, step] of steps.entries()) {
    const path = [...io.path, index];
    if (index < startAt) {
      const extra = { disabled: !step.enabled, ...(opts.reused ? { reused: opts.reused } : {}) };
      out.push(newStep(index, identity(step), 'skipped', extra));
      io.emit({ type: 'step-skip', path, name: step.name, disabled: !step.enabled });
      continue;
    }
    if (!step.enabled || stop || io.signal.aborted) {
      out.push(newStep(index, identity(step), 'skipped', { disabled: !step.enabled }));
      io.emit({ type: 'step-skip', path, name: step.name, disabled: !step.enabled });
      continue;
    }
    await yieldToLoop();
    io.emit({ type: 'step-start', path, name: step.name, total });
    const blank = () => newStep(index, identity(step), 'error');
    const before = topLevel && !resumeAt ? ctx.snapshot() : undefined;
    let outcome: StepOutcome;
    if (io.budget.take() !== 'ok') {
      outcome = { step: { ...blank(), error: io.budget.stopMessage() }, extracted: {} };
    } else {
      const handler = io.registry.get(step.type);
      outcome = handler
        ? await attempt(() => handler.run(step, ctx, { ...io, path }, index), blank)
        : { step: { ...blank(), error: NOT_AVAILABLE }, extracted: {} };
    }
    const stored = settle(outcome, ctx);
    out.push(stored);
    io.emit({ type: 'step-complete', path, step: stored });
    if (stored.status !== 'passed' && (!step.continueOnFailure || io.budget.stopped)) {
      stop = true;
      if (before && !step.continueOnFailure)
        resumeAt = { stepId: step.id, stepIndex: index, state: before };
    }
  }
  return resumeAt ? { steps: out, resumeAt } : { steps: out };
}

export type TestCaseInput = {
  apiId: string | null;
  request: RequestSpec;
  assertions: Assertion[];
};

// A test case runs as one request step named after its method and URL, without extracts.
export async function runTestCase(
  test: TestCaseInput,
  ctx: RunContext,
  io: StepIo,
): Promise<RunStep> {
  const name = `${test.request.method} ${test.request.url}`;
  const path = [...io.path, 0];
  const blank = () => newStep(0, { id: null, name, type: 'request' }, 'error');
  io.emit({ type: 'step-start', path, name, total: 1 });
  const api = io.registry.get('api') as ApiStepHandler | undefined;
  if (!api) throw new Error('The API step handler is not registered.');
  const outcome =
    io.budget.take() !== 'ok'
      ? { step: { ...blank(), error: io.budget.stopMessage() }, extracted: {} }
      : await attempt(
          () =>
            runApiStep(
              { id: null, name, type: 'request' },
              {
                apiId: test.apiId,
                request: test.request,
                assertions: test.assertions,
                extracts: [],
              },
              ctx,
              { ...io, path },
              0,
              api.runner,
            ),
          blank,
        );
  const stored = settle(outcome, ctx);
  io.emit({ type: 'step-complete', path, step: stored });
  return stored;
}
