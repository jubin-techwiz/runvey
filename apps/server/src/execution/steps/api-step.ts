import type {
  Assertion,
  AssertionResult,
  Extract as ExtractRule,
  PollOptions,
  PollRecord,
  RequestSpec,
  RunStepResponse,
  WorkflowStep,
} from '@runvey/contracts';
import { evaluateAssertions } from '../assertions.ts';
import { runExtracts } from '../extracts.ts';
import { parseJsonBody } from '../jsonpath.ts';
import { type Identity, newStep } from '../new-step.ts';
import { type PollResult, pollRequest } from '../poll.ts';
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
  poll?: PollOptions | null;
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

const mmss = (ms: number) =>
  `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

// What a poll adds to the step: one assertion for its verdict, and the error when it ended badly.
function pollVerdict(poll: PollResult): { assertion: AssertionResult; error: string | null } {
  const took = `${poll.attempts} attempt${poll.attempts === 1 ? '' : 's'} (${mmss(poll.elapsedMs)})`;
  const detail = poll.detail ? { detail: poll.detail } : {};
  switch (poll.outcome) {
    case 'met':
      return { assertion: { name: `Poll until: met after ${took}`, passed: true }, error: null };
    case 'failWhen':
      return {
        assertion: {
          name: `Poll until: a stop condition matched after ${took}`,
          passed: false,
          ...detail,
        },
        error: `Poll until stopped early after ${took}: ${poll.detail}.`,
      };
    case 'timeout':
      return {
        assertion: { name: `Poll until: not met after ${took}`, passed: false, ...detail },
        error: `Poll until wasn't met after ${took}${poll.detail ? `: ${poll.detail}` : ''}.`,
      };
    case 'stopped':
      return {
        assertion: { name: `Poll until: stopped after ${took}`, passed: false },
        error: `Poll until was cancelled after ${took}.`,
      };
  }
}

const pollRecord = (poll: PollResult): PollRecord => ({
  outcome: poll.outcome,
  attempts: poll.attempts,
  log: poll.log,
});

// One request with its assertions and extracts: an API step, or a test case's only step. With
// poll options it repeats until they say stop; the assertions and extracts use the last response.
export async function runApiStep(
  who: Identity,
  call: ApiCall,
  ctx: RunContext,
  io: StepIo,
  index: number,
  runner: RequestRunner,
): Promise<StepOutcome> {
  const sendOnce = async () => {
    const one = await runner.send({
      spec: call.request,
      apiId: call.apiId,
      env: ctx.env,
      extraVars: ctx.vars,
      secretVars: ctx.secretNames,
      signal: io.signal,
    });
    ctx.known.absorb(one.known);
    return one;
  };
  const poll = call.poll ? await pollRequest(sendOnce, call.poll, io) : null;
  const sent = poll ? poll.last : await sendOnce();
  if (!sent) {
    return {
      step: newStep(index, who, 'error', {
        error: 'Cancelled.',
        ...(poll ? { poll: pollRecord(poll) } : {}),
      }),
      extracted: {},
    };
  }

  const body = sent.response ? sent.response.body.toString('utf8') : null;
  const assertions = evaluateAssertions(
    sent.response && body !== null ? { status: sent.response.status, body } : null,
    call.assertions,
  );
  const verdict = poll ? pollVerdict(poll) : null;
  if (verdict) assertions.push(verdict.assertion);
  const extracts =
    body !== null && call.extracts.length > 0
      ? runExtracts(parseJsonBody(body), call.extracts)
      : { values: {}, warnings: [] };
  const status =
    sent.error || poll?.outcome === 'stopped'
      ? 'error'
      : assertions.some((a) => !a.passed)
        ? 'failed'
        : 'passed';
  return {
    step: newStep(index, who, status, {
      ...(call.apiId ? { apiId: call.apiId } : {}),
      durationMs: poll ? poll.elapsedMs : sent.durationMs,
      request: sent.request,
      response: storedResponse(sent),
      assertions,
      extracted: extracts.values,
      warnings: [...sent.warnings, ...extracts.warnings],
      error: sent.error ?? verdict?.error ?? null,
      curl: sent.curl,
      poll: poll ? pollRecord(poll) : null,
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
