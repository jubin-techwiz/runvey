import type {
  Assertion,
  Extract as ExtractRule,
  RequestSpec,
  RunStepResponse,
  WorkflowStep,
} from '@runvey/contracts';
import { evaluateAssertions } from '../assertions.ts';
import { runExtracts } from '../extracts.ts';
import { parseJsonBody } from '../jsonpath.ts';
import { type Identity, newStep } from '../new-step.ts';
import { type RequestRunner, responseView, type SentRequest } from '../request-runner.ts';
import type { RunContext } from '../run-context.ts';
import type { StepHandler, StepIo, StepOutcome } from '../step-registry.ts';

// The most of a response body a run stores. Assertions and extracts always see the whole body (up
// to RUNVEY_MAX_RESPONSE_MB).
export const STORED_BODY_BYTES = 1024 * 1024;

type ApiStep = Extract<WorkflowStep, { type: 'api' }>;
export type ApiCall = {
  apiId: string | null;
  request: RequestSpec;
  assertions: Assertion[];
  extracts: ExtractRule[];
};

function storedResponse(sent: SentRequest): RunStepResponse | null {
  const res = sent.response;
  if (!res) return null;
  if (res.body.length <= STORED_BODY_BYTES) return sent.view;
  const cut = responseView(
    { ...res, body: res.body.subarray(0, STORED_BODY_BYTES), truncated: true },
    sent.durationMs,
  );
  return { ...cut, sizeBytes: res.body.length };
}

// One request with its assertions and extracts: an API step, or a test case's only step.
export async function runApiStep(
  who: Identity,
  call: ApiCall,
  ctx: RunContext,
  io: StepIo,
  index: number,
  runner: RequestRunner,
): Promise<StepOutcome> {
  const sent = await runner.send({
    spec: call.request,
    apiId: call.apiId,
    env: ctx.env,
    extraVars: ctx.vars,
    secretVars: ctx.secretNames,
    signal: io.signal,
  });
  ctx.known.absorb(sent.known);
  const body = sent.response ? sent.response.body.toString('utf8') : null;
  const assertions = evaluateAssertions(
    sent.response && body !== null ? { status: sent.response.status, body } : null,
    call.assertions,
  );
  const extracts =
    body !== null && call.extracts.length > 0
      ? runExtracts(parseJsonBody(body), call.extracts)
      : { values: {}, warnings: [] };
  const status = sent.error ? 'error' : assertions.some((a) => !a.passed) ? 'failed' : 'passed';
  return {
    step: newStep(index, who, status, {
      durationMs: sent.durationMs,
      request: sent.request,
      response: storedResponse(sent),
      assertions,
      extracted: extracts.values,
      warnings: [...sent.warnings, ...extracts.warnings],
      error: sent.error,
      curl: sent.curl,
    }),
    extracted: extracts.values,
  };
}

export type ApiStepHandler = StepHandler<ApiStep> & { runner: RequestRunner };

export function apiStepHandler(runner: RequestRunner): ApiStepHandler {
  return {
    type: 'api',
    runner,
    run: (step, ctx, io, index) =>
      runApiStep({ id: step.id, name: step.name, type: 'api' }, step, ctx, io, index, runner),
  };
}
