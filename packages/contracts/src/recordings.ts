import { z } from 'zod';
import { BrowserAction, BrowserExtract } from './browser.ts';
import { VariableName } from './environments.ts';
import { WorkflowStep } from './tests.ts';

// Recording a browser flow: Runvey opens the start URL in its own browser, the person uses the
// page through the live view, and each action arrives as a recorded event. A value typed into a
// password field never leaves the server: events show dots.

const Id = z.string().min(1).max(64);

export const PASSWORD_MASK = '••••••';

// What the web app is told a person typed.
export const maskTyped = (value: string, isPassword: boolean): string =>
  isPassword ? PASSWORD_MASK : value;

export const StartRecordingRequest = z
  .object({
    startUrl: z.url({ protocol: /^https?$/, error: 'Enter an http or https URL.' }).max(8192),
    // Whose base URL and hosts the recording is for; none when omitted.
    environmentId: Id.nullable().optional(),
  })
  .meta({ id: 'StartRecordingRequest' });
export type StartRecordingRequest = z.infer<typeof StartRecordingRequest>;

export const RecordedEventType = z.enum([
  'navigate',
  'click',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
]);
export type RecordedEventType = z.infer<typeof RecordedEventType>;

export const RecordedEvent = z
  .object({
    seq: z.number().int().nonnegative(),
    type: RecordedEventType,
    selector: z.string().optional(),
    // The next best selectors, used as fallbacks.
    fallbackSelectors: z.array(z.string()).max(5).optional(),
    // A password always reads PASSWORD_MASK.
    value: z.string().optional(),
    url: z.string(),
    // Epoch milliseconds.
    at: z.number().int().nonnegative(),
    // Removed by the person; kept so later events keep their numbers.
    removed: z.boolean(),
    // A screenshot was taken after this event (GET /recordings/:id/screenshots/:seq).
    screenshot: z.boolean(),
  })
  .meta({ id: 'RecordedEvent' });
export type RecordedEvent = z.infer<typeof RecordedEvent>;

export const RecordingStatus = z.enum(['recording', 'stopped']);
export type RecordingStatus = z.infer<typeof RecordingStatus>;

export const Recording = z
  .object({
    id: z.string(),
    startUrl: z.string(),
    environmentId: z.string().nullable(),
    status: RecordingStatus,
    startedAt: z.iso.datetime(),
    // An open recording closes by itself at this time.
    expiresAt: z.iso.datetime(),
    events: z.array(RecordedEvent),
  })
  .meta({ id: 'Recording' });
export type Recording = z.infer<typeof Recording>;

// The recording's stream (SSE).
export const RecordingEvent = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('event-added'), event: RecordedEvent }),
    z.object({ type: z.literal('event-updated'), event: RecordedEvent }),
    z.object({ type: z.literal('screenshot'), seq: z.number().int().nonnegative() }),
    z.object({ type: z.literal('stopped'), recording: Recording }),
    // Discarded, expired, or the browser went away.
    z.object({
      type: z.literal('closed'),
      reason: z.enum(['discarded', 'expired', 'browser-closed']),
    }),
  ])
  .meta({ id: 'RecordingEvent' });
export type RecordingEvent = z.infer<typeof RecordingEvent>;

// ---- review: proposals made by rules, each kept or dropped by the person

const ProposalBase = {
  id: z.string(),
  label: z.string(),
  // Found by a rule (true), or offered for every typed value (false).
  detected: z.boolean(),
};

export const ProposedVariable = z
  .object({
    ...ProposalBase,
    kind: z.enum([
      'email',
      'password',
      'username',
      'phone',
      'firstName',
      'lastName',
      'company',
      'searchQuery',
      'token',
      'url',
      'other',
    ]),
    name: VariableName,
    secret: z.boolean(),
    // The recorded value, which becomes the variable's default. Never sent for a secret.
    value: z.string().nullable(),
    // The actions in the proposed step that use it.
    actionIndexes: z.array(z.number().int().nonnegative()),
  })
  .meta({ id: 'ProposedVariable' });
export type ProposedVariable = z.infer<typeof ProposedVariable>;

export const ProposedExtract = z
  .object({
    ...ProposalBase,
    kind: z.enum(['token', 'cookie', 'path-id']),
    extract: BrowserExtract,
  })
  .meta({ id: 'ProposedExtract' });
export type ProposedExtract = z.infer<typeof ProposedExtract>;

export const ProposedAssertion = z
  .object({
    ...ProposalBase,
    kind: z.enum(['url-check', 'api-status']),
    // The check, as an action (evaluate or waitForResponse).
    action: BrowserAction,
    // It goes after actions[insertAfterIndex]; -1 puts it at the end.
    insertAfterIndex: z.number().int().min(-1),
  })
  .meta({ id: 'ProposedAssertion' });
export type ProposedAssertion = z.infer<typeof ProposedAssertion>;

export const RecordingReview = z
  .object({
    // A browser step, with secret values already {{variables}}.
    step: WorkflowStep,
    variables: z.array(ProposedVariable),
    extracts: z.array(ProposedExtract),
    assertions: z.array(ProposedAssertion),
    // How many API calls the recording saw, for "API workflow from this flow".
    apiCalls: z.number().int().nonnegative(),
    // What was cut to fit a step (a very long recording or typed value).
    warnings: z.array(z.string()).optional(),
  })
  .meta({ id: 'RecordingReview' });
export type RecordingReview = z.infer<typeof RecordingReview>;

// The save stage: each recorded password goes into an environment as a secret variable.
export const SaveRecordingSecretsRequest = z
  .object({
    environmentId: Id,
    // The review's password variables (password, password2, ...).
    names: z.array(VariableName).min(1).max(10),
  })
  .meta({ id: 'SaveRecordingSecretsRequest' });
export type SaveRecordingSecretsRequest = z.infer<typeof SaveRecordingSecretsRequest>;

export const SavedRecordingSecrets = z
  .object({
    // Added to the environment as secrets.
    saved: z.array(z.string()),
    // Already defined in the environment, so left as they were.
    kept: z.array(z.string()),
  })
  .meta({ id: 'SavedRecordingSecrets' });
export type SavedRecordingSecrets = z.infer<typeof SavedRecordingSecrets>;
