import { z } from 'zod';
import { HttpMethod } from './apis.ts';
import { VariableName } from './environments.ts';
import { RunStep } from './runs.ts';
import { Assertion, Extract } from './tests.ts';

// An API workflow draft: the API calls behind a browser flow, shaped for review (Stitch ADR
// 0006). The web app holds it and sends it back with each request; the server stores nothing,
// and a draft never holds a secret's value (secrets are empty {{variables}}).

const Id = z.string().min(1).max(64);
export const MAX_DRAFT_CALLS = 200;
export const MAX_DRAFT_BODY_BYTES = 64 * 1024;

const jsonSize = (v: unknown) => new TextEncoder().encode(JSON.stringify(v) ?? '').length;

// Why a call is hidden, not just unselected. `asset` also covers non-API requests.
export const HiddenReason = z.enum([
  'analytics',
  'asset',
  'preflight',
  'duplicate',
  'other-host',
  'non-http',
]);

export const ApiDraftCall = z
  .object({
    // c1, c2… in time order.
    id: z.string().min(1).max(16),
    // The recorded action (or browser step) that caused it.
    group: z.object({ key: z.string().max(64), label: z.string().max(500) }),
    include: z.boolean(),
    hiddenReason: HiddenReason.optional(),
    // Why it is listed unselected (a failed call, a multipart body…).
    note: z.string().max(500).optional(),
    name: z.string().min(1).max(200),
    method: HttpMethod,
    // The origin it was recorded against.
    host: z.string().max(2000),
    // A path for the primary host; {{baseUrl2}}/… for another selected host.
    path: z.string().max(8192),
    queryParams: z.record(z.string().max(512), z.string().max(8192)),
    headers: z.record(z.string().max(256), z.string().max(8192)),
    body: z
      .unknown()
      .optional()
      .refine(
        (b) => b === undefined || jsonSize(b) <= MAX_DRAFT_BODY_BYTES,
        'A call body can be at most 64 KB.',
      ),
    recordedStatus: z.number().int().optional(),
    extracts: z.array(Extract).max(50),
    assertions: z.array(Assertion).max(50),
    // Secret variables it uses.
    secretRefs: z.array(VariableName).max(50),
    // Earlier calls that provide a variable it uses.
    dependsOn: z.array(z.string().max(16)).max(200),
    // Cookie names only.
    cookie: z
      .object({
        sets: z.array(z.string()).max(100).optional(),
        sends: z.array(z.string()).max(100).optional(),
      })
      .optional(),
  })
  .meta({ id: 'ApiDraftCall' });
export type ApiDraftCall = z.infer<typeof ApiDraftCall>;

export const ApiDraftHost = z
  .object({
    origin: z.string().max(2000),
    calls: z.number().int().nonnegative(),
    selected: z.boolean(),
    // None for the primary host (the environment's base URL); baseUrl2, baseUrl3… for others.
    variable: VariableName.optional(),
  })
  .meta({ id: 'ApiDraftHost' });
export type ApiDraftHost = z.infer<typeof ApiDraftHost>;

export const ApiDraftVariable = z
  .object({ name: VariableName, value: z.string().max(10_000), secret: z.boolean() })
  .meta({ id: 'ApiDraftVariable' });
export type ApiDraftVariable = z.infer<typeof ApiDraftVariable>;

export const ApiDraftWarning = z
  .object({
    code: z.enum([
      'cookie-session',
      'missing-provider',
      'host-not-trusted',
      'reduced-quality',
      'truncated',
      'capture-incomplete',
    ]),
    message: z.string().max(2000),
    callIds: z.array(z.string().max(16)).max(MAX_DRAFT_CALLS).optional(),
  })
  .meta({ id: 'ApiDraftWarning' });
export type ApiDraftWarning = z.infer<typeof ApiDraftWarning>;

export const ApiDraft = z
  .object({
    source: z.enum(['recording', 'capture', 'latest-run']),
    sourceName: z.string().max(200).optional(),
    hosts: z.array(ApiDraftHost).max(50),
    calls: z
      .array(ApiDraftCall)
      .max(MAX_DRAFT_CALLS, `A draft can have at most ${MAX_DRAFT_CALLS} calls.`),
    variables: z.array(ApiDraftVariable).max(200),
    warnings: z.array(ApiDraftWarning).max(50),
  })
  .meta({ id: 'ApiDraft' });
export type ApiDraft = z.infer<typeof ApiDraft>;

// ---- requests

export const DraftFromRecordingRequest = z.object({}).meta({ id: 'DraftFromRecordingRequest' });
export type DraftFromRecordingRequest = z.infer<typeof DraftFromRecordingRequest>;

// The latest stored run of a browser step (reduced quality: bodies were cut at 50 KB).
export const DraftFromRunRequest = z
  .object({ runId: Id, stepIndex: z.number().int().nonnegative() })
  .meta({ id: 'DraftFromRunRequest' });
export type DraftFromRunRequest = z.infer<typeof DraftFromRunRequest>;

// Runs the workflow once to capture its calls in full. It really runs, so it needs confirming.
export const CaptureRunRequest = z
  .object({
    workflowId: Id,
    environmentId: Id.nullable().optional(),
    confirmedRun: z.literal(true, 'Confirm that the workflow will really run.'),
    // Needed for a protected environment, as for any run.
    confirmProduction: z.boolean().optional(),
  })
  .meta({ id: 'CaptureRunRequest' });
export type CaptureRunRequest = z.infer<typeof CaptureRunRequest>;

// Tries the selected calls. Only GET is sent unless confirmedMutating.
export const PreviewRunRequest = z
  .object({
    draft: ApiDraft,
    environmentId: Id.nullable().optional(),
    values: z
      .record(VariableName, z.string().max(10_000))
      .refine((m) => Object.keys(m).length <= 200, 'Use at most 200 values.'),
    confirmedMutating: z.boolean().optional(),
    // Needed for a protected environment, as in Try.
    confirmProduction: z.boolean().optional(),
  })
  .meta({ id: 'PreviewRunRequest' });
export type PreviewRunRequest = z.infer<typeof PreviewRunRequest>;

export const PreviewCallResult = z
  .object({
    callId: z.string(),
    // waiting: an earlier call it needs did not run or did not pass, so it was not sent.
    state: z.enum(['passed', 'failed', 'error', 'not-run', 'waiting']),
    reason: z.string().optional(),
    // A 401 or 403 on a call that sent no credentials: it probably needs the sign-in call.
    hint: z.literal('needs-login').optional(),
    // The call as it ran, masked. Never stored.
    step: RunStep.optional(),
  })
  .meta({ id: 'PreviewCallResult' });
export type PreviewCallResult = z.infer<typeof PreviewCallResult>;

export const PreviewRunResult = z
  .object({
    results: z.array(PreviewCallResult),
    // Secret variables with no value and no earlier call that provides them. When there are
    // any, nothing was sent.
    missingSecrets: z.array(z.string()),
  })
  .meta({ id: 'PreviewRunResult' });
export type PreviewRunResult = z.infer<typeof PreviewRunResult>;

export const CreateFromDraftRequest = z
  .object({ draft: ApiDraft, name: z.string().trim().min(1, 'Give it a name.').max(200) })
  .meta({ id: 'CreateFromDraftRequest' });
export type CreateFromDraftRequest = z.infer<typeof CreateFromDraftRequest>;
