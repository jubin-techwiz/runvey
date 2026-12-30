import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { type PollOptions, type RunEvent, WorkflowStep } from '@runvey/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { netPolicyFrom } from '../../src/config/env.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { workspaces } from '../../src/db/schema/index.ts';
import { runSequence } from '../../src/execution/executor.ts';
import { type PollClock, pollRequest } from '../../src/execution/poll.ts';
import { RequestRunner, type SentRequest } from '../../src/execution/request-runner.ts';
import { createRunBudget } from '../../src/execution/run-budget.ts';
import { createRunContext } from '../../src/execution/run-context.ts';
import { createStepRegistry, type StepIo } from '../../src/execution/step-registry.ts';
import { KnownSecrets } from '../../src/security/known-secrets.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { createTestDb } from '../support/db.ts';
import { testEnv } from '../support/env.ts';
import { testKeyring } from '../support/keyring.ts';

const sent = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): SentRequest => ({
  request: { method: 'GET', url: 'http://127.0.0.1/job', headers: {} },
  response: {
    status,
    statusMessage: 'OK',
    headers: { 'content-type': 'application/json', ...headers },
    body: Buffer.from(JSON.stringify(body)),
    truncated: false,
    finalUrl: 'http://127.0.0.1/job',
  },
  view: null,
  error: null,
  failure: null,
  durationMs: 1,
  warnings: [],
  curl: '',
  known: new KnownSecrets(),
});

// Fake time: sleeping moves the clock on.
function fakeClock(onSleep?: (ms: number) => void) {
  const waits: number[] = [];
  let t = 0;
  const clock: PollClock = {
    now: () => t,
    async sleep(ms) {
      waits.push(ms);
      onSleep?.(ms);
      t += ms;
    },
  };
  return { clock, waits };
}

const options = (over: Partial<PollOptions> = {}): PollOptions => ({
  until: [{ type: 'jsonpath', jsonPath: '$.state', op: 'equals', expected: 'done' }],
  failWhen: [],
  intervalMs: 1000,
  timeoutMs: 300_000,
  backoff: 'none',
  honourRetryAfter: true,
  ...over,
});

function ioWith(clock: PollClock, signal = new AbortController().signal) {
  const events: RunEvent[] = [];
  const io: StepIo = {
    emit: (e) => events.push(e),
    signal,
    budget: createRunBudget({ maxSteps: 100, maxDepth: 5, maxSeconds: 3600 }, clock),
    path: [2],
    registry: new Map(),
  };
  return { io, events };
}

// Answers from a list, repeating the last one.
const answers = (...list: SentRequest[]) => {
  let n = 0;
  return async () => list[Math.min(n++, list.length - 1)] as SentRequest;
};

describe('poll until', () => {
  it('met after three attempts', async () => {
    const { clock, waits } = fakeClock();
    const { io, events } = ioWith(clock);
    const r = await pollRequest(
      answers(
        sent(200, { state: 'busy' }),
        sent(200, { state: 'busy' }),
        sent(200, { state: 'done' }),
      ),
      options(),
      io,
      clock,
    );
    expect(r.outcome).toBe('met');
    expect(r.attempts).toBe(3);
    expect(waits).toEqual([1000, 1000]);
    expect(r.last?.response?.body.toString()).toContain('done');
    const progress = events.filter((e) => e.type === 'step-progress');
    expect(progress.map((e) => [e.path, e.attempt, e.lastStatus, e.nextInMs])).toEqual([
      [[2], 1, 200, 1000],
      [[2], 2, 200, 1000],
      [[2], 3, 200, null],
    ]);
  });

  it('timeout', async () => {
    const { clock } = fakeClock();
    const r = await pollRequest(
      answers(sent(200, { state: 'busy' })),
      options({ timeoutMs: 3500 }),
      ioWith(clock).io,
      clock,
    );
    expect(r).toMatchObject({ outcome: 'timeout', attempts: 4 });
  });

  it('the run budget ends the wait as a timeout', async () => {
    const { clock } = fakeClock();
    const { io } = ioWith(clock);
    io.budget = createRunBudget({ maxSteps: 100, maxDepth: 5, maxSeconds: 10 }, clock);
    const r = await pollRequest(answers(sent(200, { state: 'busy' })), options(), io, clock);
    expect(r.outcome).toBe('timeout');
    expect(r.attempts).toBe(11);
  });

  it('failWhen wins over until', async () => {
    const { clock } = fakeClock();
    const r = await pollRequest(
      answers(sent(200, { state: 'done' })),
      options({ failWhen: [{ type: 'status', op: 'equals', expected: 200 }] }),
      ioWith(clock).io,
      clock,
    );
    expect(r).toMatchObject({
      outcome: 'failWhen',
      attempts: 1,
      detail: 'stop condition 1 matched (status)',
    });
  });

  it('linear and exponential backoff', async () => {
    const busy = sent(200, { state: 'busy' });
    const done = sent(200, { state: 'done' });
    const run = async (over: Partial<PollOptions>) => {
      const { clock, waits } = fakeClock();
      await pollRequest(answers(busy, busy, busy, done), options(over), ioWith(clock).io, clock);
      return waits;
    };
    expect(await run({ backoff: 'linear' })).toEqual([1000, 2000, 3000]);
    expect(await run({ backoff: 'exponential' })).toEqual([1000, 2000, 4000]);
    expect(await run({ backoff: 'exponential', intervalMs: 40_000 })).toEqual([
      40_000, 60_000, 60_000,
    ]);
  });

  it('Retry-After header and JSONPath are honoured and clamped', async () => {
    const done = sent(200, { state: 'done' });
    const firstWait = async (first: SentRequest, over: Partial<PollOptions> = {}) => {
      const { clock, waits } = fakeClock();
      await pollRequest(answers(first, done), options(over), ioWith(clock).io, clock);
      return waits[0];
    };
    expect(await firstWait(sent(503, {}, { 'retry-after': '5' }))).toBe(5000);
    expect(await firstWait(sent(503, {}, { 'retry-after': '120' }))).toBe(60_000);
    // Shorter than the interval: the interval wins.
    expect(await firstWait(sent(503, {}, { 'retry-after': '0' }))).toBe(1000);
    expect(await firstWait(sent(503, {}, { 'retry-after': new Date(3000).toUTCString() }))).toBe(
      3000,
    );
    expect(await firstWait(sent(200, { retry: 7 }), { retryAfterJsonPath: '$.retry' })).toBe(7000);
    expect(
      await firstWait(sent(503, {}, { 'retry-after': '5' }), { honourRetryAfter: false }),
    ).toBe(1000);
  });

  it('cancel stops the wait', async () => {
    const controller = new AbortController();
    const { clock } = fakeClock(() => controller.abort());
    const r = await pollRequest(
      answers(sent(200, { state: 'busy' })),
      options(),
      ioWith(clock, controller.signal).io,
      clock,
    );
    expect(r).toMatchObject({ outcome: 'stopped', attempts: 1 });
  });

  it('log keeps first 10 and last 40', async () => {
    const { clock } = fakeClock();
    const busy = Array.from({ length: 59 }, () => sent(200, { state: 'busy' }));
    const r = await pollRequest(
      answers(...busy, sent(200, { state: 'done' })),
      options(),
      ioWith(clock).io,
      clock,
    );
    expect(r.attempts).toBe(60);
    expect(r.log).toHaveLength(50);
    expect(r.log[9]?.attempt).toBe(10);
    expect(r.log[10]?.attempt).toBe(21);
    expect(r.log.at(-1)).toMatchObject({ attempt: 60, status: 200 });
  });
});

describe('a polling API step', () => {
  const WS = crypto.randomUUID();
  let h: DbHandle;
  let base = '';
  let calls = 0;
  const server = http.createServer((_req, res) => {
    calls += 1;
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ state: calls >= 2 ? 'done' : 'busy' }));
  });
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    h = await createTestDb();
    await h.db.insert(workspaces).values({ id: WS, name: 'W', kind: 'team' });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await h?.close();
  });

  it('records the attempts and checks its assertions on the last response', async () => {
    const runner = new RequestRunner({
      db: h.db,
      keyring: testKeyring,
      guard: createNetGuard(netPolicyFrom(testEnv)),
    });
    const registry = createStepRegistry({ runner, loadWorkflow: async () => undefined });
    const step = WorkflowStep.parse({
      id: 'job',
      name: 'Wait for job',
      type: 'api',
      request: { method: 'GET', url: `${base}/job` },
      assertions: [{ type: 'jsonpath', jsonPath: '$.state', op: 'equals', expected: 'done' }],
      poll: options({ intervalMs: 500 }),
    });
    const {
      steps: [out],
    } = await runInWorkspace(
      { workspaceId: WS, role: 'owner', actor: { kind: 'system', name: 't' } },
      () =>
        runSequence([step], createRunContext({ env: undefined }), {
          emit: () => {},
          signal: new AbortController().signal,
          budget: createRunBudget({ maxSteps: 10, maxDepth: 5, maxSeconds: 60 }),
          path: [],
          registry,
        }),
    );
    expect(out?.status).toBe('passed');
    expect(out?.poll).toMatchObject({ outcome: 'met', attempts: 2 });
    expect(out?.assertions.map((a) => a.passed)).toEqual([true, true]);
    expect(out?.assertions[1]?.name).toMatch(/^Poll until: met after 2 attempts/);
  });
});
