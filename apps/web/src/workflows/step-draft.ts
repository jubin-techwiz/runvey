import type {
  Extract as ExtractRule,
  PollOptions,
  TransformOperation,
  WorkflowStep,
} from '@runvey/contracts';
import {
  type AssertionDraft,
  assertionFromDraft,
  draftFromAssertion,
  NEW_ASSERTION,
} from '@/requests/AssertionsEditor.tsx';
import { draftFromSpec, type RequestDraft, specFromDraft } from '@/requests/request-draft.ts';
import {
  type BrowserDraft,
  browserFromDraft,
  browserProblem,
  draftFromBrowser,
  newBrowser,
} from './browser/browser-draft.ts';

type Base = { id: string; name: string; enabled: boolean; continueOnFailure: boolean };

// Seconds as typed; saved as milliseconds.
export type PollDraft = {
  until: AssertionDraft[];
  failWhen: AssertionDraft[];
  intervalS: string;
  timeoutS: string;
  backoff: PollOptions['backoff'];
  honourRetryAfter: boolean;
  retryAfterJsonPath: string;
};

export type StepDraft =
  | (Base & {
      type: 'api';
      apiId: string | null;
      request: RequestDraft;
      assertions: AssertionDraft[];
      extracts: ExtractRule[];
      poll: PollDraft | null;
    })
  | (Base & { type: 'transform'; transform: TransformOperation; extracts: ExtractRule[] })
  | (Base & { type: 'workflow'; workflowId: string })
  | (Base & { type: 'browser'; browser: BrowserDraft });

export type StepType = StepDraft['type'];

const base = (s: WorkflowStep): Base => ({
  id: s.id,
  name: s.name,
  enabled: s.enabled,
  continueOnFailure: s.continueOnFailure,
});

export const NEW_POLL: PollDraft = {
  until: [{ ...NEW_ASSERTION }],
  failWhen: [],
  intervalS: '5',
  timeoutS: '300',
  backoff: 'none',
  honourRetryAfter: true,
  retryAfterJsonPath: '',
};

const pollDraft = (p: PollOptions): PollDraft => ({
  until: p.until.map(draftFromAssertion),
  failWhen: p.failWhen.map(draftFromAssertion),
  intervalS: String(p.intervalMs / 1000),
  timeoutS: String(p.timeoutMs / 1000),
  backoff: p.backoff,
  honourRetryAfter: p.honourRetryAfter,
  retryAfterJsonPath: p.retryAfterJsonPath ?? '',
});

const pollOptions = (p: PollDraft): PollOptions => ({
  until: p.until.map(assertionFromDraft),
  failWhen: p.failWhen.map(assertionFromDraft),
  intervalMs: Math.round(Number(p.intervalS) * 1000),
  timeoutMs: Math.round(Number(p.timeoutS) * 1000),
  backoff: p.backoff,
  honourRetryAfter: p.honourRetryAfter,
  ...(p.retryAfterJsonPath.trim() ? { retryAfterJsonPath: p.retryAfterJsonPath.trim() } : {}),
});

export function draftFromStep(s: WorkflowStep): StepDraft {
  switch (s.type) {
    case 'api':
      return {
        ...base(s),
        type: 'api',
        apiId: s.apiId,
        request: draftFromSpec(s.request),
        assertions: s.assertions.map(draftFromAssertion),
        extracts: s.extracts.map((e) => ({ ...e })),
        poll: s.poll ? pollDraft(s.poll) : null,
      };
    case 'transform':
      return { ...base(s), type: 'transform', transform: s.transform, extracts: [...s.extracts] };
    case 'workflow':
      return { ...base(s), type: 'workflow', workflowId: s.workflowId };
    case 'browser':
      return { ...base(s), type: 'browser', browser: draftFromBrowser(s.browser) };
  }
}

const cleanExtracts = (rows: ExtractRule[]) =>
  rows.filter((e) => e.variable.trim() || e.jsonPath.trim());

export function stepFromDraft(d: StepDraft): WorkflowStep {
  const b = { id: d.id, name: d.name, enabled: d.enabled, continueOnFailure: d.continueOnFailure };
  switch (d.type) {
    case 'api':
      return {
        ...b,
        type: 'api',
        apiId: d.apiId,
        request: specFromDraft(d.request),
        assertions: d.assertions.map(assertionFromDraft),
        extracts: cleanExtracts(d.extracts),
        poll: d.poll ? pollOptions(d.poll) : null,
      };
    case 'transform':
      return {
        ...b,
        type: 'transform',
        transform: d.transform,
        extracts: cleanExtracts(d.extracts),
      };
    case 'workflow':
      return { ...b, type: 'workflow', workflowId: d.workflowId };
    case 'browser':
      return { ...b, type: 'browser', browser: browserFromDraft(d.browser) };
  }
}

const newId = () => `s${crypto.randomUUID().slice(0, 8)}`;

// A new browser step opens the environment's base URL when there is one.
export function newStep(type: StepType, opts: { hasBaseUrl?: boolean } = {}): StepDraft {
  const b = { id: newId(), enabled: true, continueOnFailure: false };
  if (type === 'browser')
    return { ...b, name: 'Browser', type, browser: newBrowser(opts.hasBaseUrl === true) };
  if (type === 'api')
    return {
      ...b,
      name: 'API request',
      type,
      apiId: null,
      request: draftFromSpec({ method: 'GET', url: '/', pathParams: {}, query: {}, headers: {} }),
      assertions: [{ ...NEW_ASSERTION }],
      extracts: [],
      poll: null,
    };
  if (type === 'transform')
    return {
      ...b,
      name: 'Transform',
      type,
      transform: { op: 'jwt-decode', input: '{{token}}' },
      extracts: [],
    };
  return { ...b, name: 'Run a workflow', type, workflowId: '' };
}

export const TRANSFORM_LABELS: Record<TransformOperation['op'], string> = {
  'jwt-decode': 'Decode a JWT',
  'json-parse': 'Parse JSON',
  'set-variable': 'Set variables',
  'js-expr': 'JavaScript expression',
};

// The first thing that would stop the workflow saving, as "Step 2 · Sign in, action 3: …".
export function stepsProblem(steps: StepDraft[]): string | null {
  for (const [i, s] of steps.entries()) {
    if (s.type !== 'browser') continue;
    const problem = browserProblem(s.browser);
    if (problem) return `Step ${i + 1} · ${s.name}, ${problem}`;
  }
  return null;
}
