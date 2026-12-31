import { z } from 'zod';
import { HttpMethod } from './apis.ts';
import { BrowserPacing, BrowserStepResult } from './browser.ts';
import { RunStatus, StepStatus, TestKind } from './kinds.ts';
import { AssertionResult } from './tests.ts';

const Id = z.string().min(1).max(64);

export const RunKind = TestKind;
export type RunKind = TestKind;

export const StepType = z
  .enum(['request', 'api', 'transform', 'workflow', 'browser'])
  .meta({ id: 'StepType' });
export type StepType = z.infer<typeof StepType>;

export const RunStepRequest = z
  .object({
    method: HttpMethod,
    url: z.string(),
    headers: z.record(z.string(), z.string()),
    // For a multipart request, a readable summary: each field as name=value, each file by name.
    body: z.string().optional(),
    // A multipart request's form as sent: field values and file names, never the file bytes.
    form: z
      .object({
        fields: z.array(z.object({ name: z.string(), value: z.string() })),
        files: z.array(
          z.object({
            field: z.string(),
            filename: z.string(),
            contentType: z.string(),
            sizeBytes: z.number().int().nonnegative(),
          }),
        ),
      })
      .optional(),
  })
  .meta({ id: 'RunStepRequest' });
export type RunStepRequest = z.infer<typeof RunStepRequest>;

export const RunStepResponse = z
  .object({
    status: z.number().int(),
    statusText: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.string(),
    bodyEncoding: z.enum(['text', 'base64']),
    sizeBytes: z.number().int().nonnegative(),
    // The stored body was cut (at 1 MiB, or at the response limit).
    truncated: z.boolean(),
    durationMs: z.number().int().nonnegative(),
  })
  .meta({ id: 'RunStepResponse' });
export type RunStepResponse = z.infer<typeof RunStepResponse>;

export const PollRecord = z
  .object({
    outcome: z.enum(['met', 'timeout', 'failWhen', 'stopped']),
    attempts: z.number().int().nonnegative(),
    // The first 10 and the last 40 attempts.
    log: z.array(
      z.object({
        attempt: z.number().int(),
        status: z.number().int().nullable(),
        elapsedMs: z.number().int(),
      }),
    ),
  })
  .meta({ id: 'PollRecord' });
export type PollRecord = z.infer<typeof PollRecord>;

// One step of a run, masked before it is stored or streamed.
export interface RunStep {
  index: number;
  stepId: string | null;
  // The API definition an API step was made from, when it has one.
  apiId?: string | null | undefined;
  name: string;
  type: StepType;
  status: StepStatus;
  // Off in the editor: skipped and not counted (a step skipped after a failure has false).
  disabled: boolean;
  durationMs: number;
  request: RunStepRequest | null;
  response: RunStepResponse | null;
  assertions: AssertionResult[];
  extracted: Record<string, string>;
  warnings: string[];
  error: string | null;
  curl: string | null;
  poll: PollRecord | null;
  // A browser step's actions, network, console and screenshots; null for other steps.
  browser: BrowserStepResult | null;
  // A step a resumed run didn't run again: the run its result came from.
  reused?: { runId: string; runNumber: number } | undefined;
  children: RunStep[];
}

export const RunStep: z.ZodType<RunStep> = z
  .object({
    index: z.number().int().nonnegative(),
    stepId: z.string().nullable(),
    apiId: z.string().nullable().optional(),
    name: z.string(),
    type: StepType,
    status: StepStatus,
    disabled: z.boolean(),
    durationMs: z.number().int().nonnegative(),
    request: RunStepRequest.nullable(),
    response: RunStepResponse.nullable(),
    assertions: z.array(AssertionResult),
    extracted: z.record(z.string(), z.string()),
    warnings: z.array(z.string()),
    error: z.string().nullable(),
    curl: z.string().nullable(),
    poll: PollRecord.nullable(),
    // Steps stored before browser steps existed have none.
    browser: BrowserStepResult.nullable().default(null),
    reused: z.object({ runId: z.string(), runNumber: z.number().int().positive() }).optional(),
    // The steps of a nested workflow.
    get children() {
      return z.array(RunStep);
    },
  })
  .meta({ id: 'RunStep' });

export const RunEnvironmentRef = z
  .object({ id: z.string(), name: z.string(), protected: z.boolean() })
  .meta({ id: 'RunEnvironmentRef' });

// What started a run: a person (manual), a schedule or a CI token, with its id and name then.
export const RunTriggerType = z.enum(['manual', 'schedule', 'ci']).meta({ id: 'RunTriggerType' });
export type RunTriggerType = z.infer<typeof RunTriggerType>;
export const RunTrigger = z
  .object({ type: RunTriggerType, refId: z.string().nullable(), name: z.string().nullable() })
  .meta({ id: 'RunTrigger' });
export type RunTrigger = z.infer<typeof RunTrigger>;

// One alert a scheduled run sent, to one channel, and whether it arrived.
export const RunAlert = z
  .object({
    channelId: z.string(),
    channelName: z.string(),
    kind: z.enum(['failed', 'recovered']),
    ok: z.boolean(),
    error: z.string().optional(),
    at: z.iso.datetime(),
  })
  .meta({ id: 'RunAlert' });
export type RunAlert = z.infer<typeof RunAlert>;

export const RunSummary = z
  .object({
    id: z.string(),
    kind: RunKind,
    refId: z.string(),
    refName: z.string(),
    runNumber: z.number().int().positive(),
    status: RunStatus,
    trigger: RunTrigger,
    environment: RunEnvironmentRef.nullable(),
    environmentSource: z.enum(['explicit', 'item', 'selected', 'none']),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    counts: z.object({
      total: z.number().int().nonnegative(),
      passed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
    }),
    failure: z
      .object({ stepIndex: z.number().int(), stepName: z.string(), message: z.string().max(300) })
      .nullable(),
    parentRunId: z.string().nullable(),
    startedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
    // The alerts this run caused; null when it caused none.
    alerts: z.array(RunAlert).nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'RunSummary' });
export type RunSummary = z.infer<typeof RunSummary>;

// Whether a failed workflow run can be re-run from its failed step, and if not, why.
export const ResumeInfo = z
  .discriminatedUnion('available', [
    z.object({
      available: z.literal(true),
      // Where the failed step is now in the workflow.
      stepIndex: z.number().int().nonnegative(),
      stepName: z.string(),
    }),
    z.object({ available: z.literal(false), reason: z.string() }),
  ])
  .meta({ id: 'ResumeInfo' });
export type ResumeInfo = z.infer<typeof ResumeInfo>;

export const Run = RunSummary.extend({
  steps: z.array(RunStep),
  // A suite's member runs, in order.
  children: z.array(RunSummary),
  // Null unless this is a failed workflow run.
  resume: ResumeInfo.nullable(),
  // The run this one continued, and the step it started at.
  resumedFrom: z
    .object({
      runId: z.string(),
      runNumber: z.number().int().positive(),
      stepIndex: z.number().int().nonnegative(),
    })
    .nullable(),
}).meta({ id: 'Run' });
export type Run = z.infer<typeof Run>;

export const ResumeRunRequest = z
  .object({
    // Required to run against a protected (production) environment.
    confirmProduction: z.boolean().optional(),
  })
  .meta({ id: 'ResumeRunRequest' });
export type ResumeRunRequest = z.infer<typeof ResumeRunRequest>;

// The 409 message when a request or run targets a protected environment without confirming.
export const PRODUCTION_CONFIRM = 'This is a production environment. Confirm to send the request.';

export const StartRunRequest = z
  .object({
    target: z.object({ kind: TestKind, id: Id }),
    // This environment, none (null), or the test's own then your selected one (omitted).
    environmentId: Id.nullable().optional(),
    variables: z
      .record(z.string().min(1).max(128), z.string().max(10_000))
      .refine((m) => Object.keys(m).length <= 100, 'Use at most 100 variables')
      .optional(),
    // Required to run against a protected (production) environment.
    confirmProduction: z.boolean().optional(),
    // Pacing for every browser step of this run, over each step's own.
    browserPacing: BrowserPacing.optional(),
  })
  .meta({ id: 'StartRunRequest' });
export type StartRunRequest = z.infer<typeof StartRunRequest>;

export const StartedRun = z.object({ runId: z.string() }).meta({ id: 'StartedRun' });
export type StartedRun = z.infer<typeof StartedRun>;

// [index] for a top-level step, [index, childIndex] inside a nested workflow.
const Path = z.array(z.number().int().nonnegative()).min(1).max(51);

export const RunEvent = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('run-start'), run: RunSummary }),
    z.object({
      type: z.literal('step-start'),
      path: Path,
      name: z.string(),
      total: z.number().int(),
    }),
    z.object({
      type: z.literal('step-progress'),
      path: Path,
      attempt: z.number().int(),
      elapsedMs: z.number().int(),
      lastStatus: z.number().int().nullable(),
      nextInMs: z.number().int().nullable(),
    }),
    z.object({ type: z.literal('step-complete'), path: Path, step: RunStep }),
    z.object({
      type: z.literal('step-skip'),
      path: Path,
      name: z.string(),
      disabled: z.boolean(),
    }),
    z.object({ type: z.literal('child-start'), run: RunSummary }),
    z.object({ type: z.literal('child-complete'), run: RunSummary }),
    z.object({ type: z.literal('run-complete'), run: RunSummary }),
  ])
  .meta({ id: 'RunEvent' });
export type RunEvent = z.infer<typeof RunEvent>;

const StatusList = z
  .string()
  .max(200)
  .transform((s) => s.split(',').filter(Boolean))
  .pipe(z.array(RunStatus));

export const RunListQuery = z
  .object({
    kind: TestKind.optional(),
    // Comma-separated, e.g. failed,error.
    status: StatusList.optional(),
    environmentId: Id.optional(),
    refId: Id.optional(),
    trigger: RunTriggerType.optional(),
    // The schedule or CI token that started them.
    triggerRefId: Id.optional(),
    q: z.string().trim().max(200).optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.enum(['when', 'name', 'status', 'duration']).default('when'),
    order: z.enum(['asc', 'desc']).default('desc'),
  })
  .meta({ id: 'RunListQuery' });
export type RunListQuery = z.infer<typeof RunListQuery>;

export const RunList = z
  .object({ runs: z.array(RunSummary), total: z.number().int().nonnegative() })
  .meta({ id: 'RunList' });
export type RunList = z.infer<typeof RunList>;

export const HomeQuery = z
  .object({
    // The browser's -getTimezoneOffset(), in minutes east of UTC.
    tz: z.coerce.number().int().min(-840).max(840).default(0),
  })
  .meta({ id: 'HomeQuery' });
export type HomeQuery = z.infer<typeof HomeQuery>;

const Totals = z.object({
  runs: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  passPercent: z.number().min(0).max(100).nullable(),
  avgDurationMs: z.number().int().nonnegative().nullable(),
});

export const HomeSummary = z
  .object({
    // Your last visit, or 24 hours ago.
    since: z.iso.datetime(),
    newFailures: z.array(RunSummary).max(10),
    totals: Totals,
    // The 14 days before; null when the history limit may have cut them.
    previous: Totals.nullable(),
    trend: z.array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        passed: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
      }),
    ),
    recent: z.array(RunSummary).max(10),
    slowestEndpoints: z
      .array(z.object({ method: z.string(), path: z.string(), maxMs: z.number().int() }))
      .max(5),
    checklist: z.object({
      hasApi: z.boolean(),
      hasTest: z.boolean(),
      hasRun: z.boolean(),
      hasSchedule: z.boolean(),
    }),
    // Schedule health: failing ones first (most failures in a row), then the next to run. At most 5.
    schedules: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          enabled: z.boolean(),
          nextRunAt: z.iso.datetime().nullable(),
          lastStatus: RunStatus.nullable(),
          consecutiveFailures: z.number().int().nonnegative(),
        }),
      )
      .max(5),
  })
  .meta({ id: 'HomeSummary' });
export type HomeSummary = z.infer<typeof HomeSummary>;
