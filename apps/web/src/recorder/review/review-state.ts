import {
  type BrowserAction,
  type CreateWorkflowRequest,
  type Environment,
  type RecordingReview,
  VariableName,
} from '@runvey/contracts';
import {
  type BrowserDraft,
  browserFromDraft,
  draftFromBrowser,
} from '@/workflows/browser/browser-draft.ts';

// The review of a stopped recording as a pure reducer: the proposals the server made by rules,
// what the person kept, and the actions as they edit them.
//
// Variables are a lens over the actions: the draft holds the values as typed, and a kept
// variable shows (and saves) {{name}} in each action that used it. Dropping it, or renaming it,
// changes those actions back or over, but an action whose value was edited by hand keeps it.

export const STAGES = ['Name', 'Variables', 'Actions', 'Extracts', 'Checks', 'Save'] as const;
export type Stage = (typeof STAGES)[number];

export type VariableChoice = { kept: boolean; name: string };

export type ReviewState = {
  review: RecordingReview;
  stage: number;
  workflowName: string;
  stepName: string;
  // Actions with their values as typed (unbaked).
  draft: BrowserDraft;
  // The key of each action the server proposed, by its index there.
  keys: string[];
  // The value each of those actions had in the review (a password is already {{password}}).
  typed: (string | undefined)[];
  variables: Record<string, VariableChoice>;
  extracts: Record<string, boolean>;
  assertions: Record<string, boolean>;
  // Where the workflow is saved to run (null: the one selected in the header).
  environmentId: string | null;
  // Recorded passwords the person chose to save to that environment, or not, by name. A name with
  // no choice is saved when the environment doesn't define it yet.
  secretChoices: Record<string, boolean>;
};

export type ReviewAction =
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'name'; workflowName?: string; stepName?: string }
  | { type: 'variable'; id: string; kept?: boolean; name?: string }
  | { type: 'draft'; draft: BrowserDraft }
  | { type: 'extract'; id: string; kept: boolean }
  | { type: 'assertion'; id: string; kept: boolean }
  | { type: 'environment'; environmentId: string | null }
  | { type: 'secret'; name: string; save: boolean };

const typedValue = (a: BrowserAction) =>
  a.type === 'fill' || a.type === 'type' ? a.value : undefined;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function initReview(
  review: RecordingReview,
  startUrl: string,
  environmentId: string | null = null,
): ReviewState {
  if (review.step.type !== 'browser') throw new Error('a recording review is a browser step');
  const draft = draftFromBrowser(review.step.browser);
  return {
    review,
    stage: 0,
    workflowName: `Recorded on ${hostOf(startUrl)}`,
    stepName: review.step.name,
    draft,
    keys: draft.actions.map((a) => a.key),
    typed: draft.actions.map((a) => typedValue(a.action)),
    variables: Object.fromEntries(
      review.variables.map((v) => [v.id, { kept: v.detected || v.secret, name: v.name }]),
    ),
    extracts: Object.fromEntries(review.extracts.map((e) => [e.id, e.detected])),
    assertions: Object.fromEntries(review.assertions.map((a) => [a.id, a.detected])),
    environmentId,
    secretChoices: {},
  };
}

// The kept passwords whose values the recording holds, by name. A password is {{name}} in the
// step from the start and can't be renamed, so its name is the one the recording knows.
export const recordedSecrets = (s: ReviewState): string[] =>
  s.review.variables
    .filter((v) => v.secret && v.value === null && s.variables[v.id]?.kept)
    .filter((v) => s.variables[v.id]?.name === v.name)
    .map((v) => v.name);

export const definesVariable = (env: Pick<Environment, 'variables'>, name: string) =>
  env.variables.some((v) => v.name === name);

// The recorded passwords to save to the environment before the workflow is created.
export function secretsToSave(s: ReviewState, env: Pick<Environment, 'variables'> | null) {
  if (!env) return [];
  return recordedSecrets(s).filter(
    (name) => !definesVariable(env, name) && (s.secretChoices[name] ?? true),
  );
}

// Whether a browser step's secrets may be typed on the recording's site: its host is the
// environment's base URL host or one of its trusted hosts. The server decides; this only warns.
export function hostCovered(
  startUrl: string,
  env: Pick<Environment, 'baseUrl' | 'trustedHosts'>,
): boolean {
  let site: URL;
  try {
    site = new URL(startUrl);
  } catch {
    return true;
  }
  const matches = (pattern: string) => {
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    let host = p;
    try {
      if (p.includes('://')) host = new URL(p).host;
    } catch {
      return false;
    }
    if (host.includes(':')) return host === site.host;
    if (host.startsWith('*.')) return site.hostname.endsWith(host.slice(1));
    return host === site.hostname;
  };
  return [env.baseUrl, ...env.trustedHosts].some(matches);
}

// A secret whose value is already {{name}} in the step: its value never reached the web app, so
// there is nothing to put back and it can't be dropped.
export const isLockedSecret = (s: ReviewState, id: string) => {
  const v = s.review.variables.find((x) => x.id === id);
  return (
    v?.secret === true &&
    v.value === null &&
    v.actionIndexes.some((i) => s.typed[i] === `{{${v.name}}}`)
  );
};

export const variableProblem = (name: string): string | null => {
  const parsed = VariableName.safeParse(name);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Enter a variable name.');
};

// Each action a variable rewrites, by key, with the value typed there.
function uses(s: ReviewState, id: string): { key: string; typed: string }[] {
  const v = s.review.variables.find((x) => x.id === id);
  if (!v) return [];
  return v.actionIndexes.flatMap((i) => {
    const key = s.keys[i];
    const typed = s.typed[i];
    return key !== undefined && typed !== undefined ? [{ key, typed }] : [];
  });
}

function mapValues(
  draft: BrowserDraft,
  change: Map<string, (value: string) => string>,
): BrowserDraft {
  return {
    ...draft,
    actions: draft.actions.map((a) => {
      const f = change.get(a.key);
      const value = typedValue(a.action);
      if (!f || value === undefined) return a;
      const next = f(value);
      return next === value ? a : { ...a, action: { ...a.action, value: next } as BrowserAction };
    }),
  };
}

const ref = (name: string) => `{{${name}}}`;

// The actions as shown and saved: kept variables in place of what was typed.
export function bakedDraft(s: ReviewState): BrowserDraft {
  const change = new Map<string, (value: string) => string>();
  for (const [id, choice] of Object.entries(s.variables)) {
    if (!choice.kept) continue;
    for (const u of uses(s, id)) change.set(u.key, (v) => (v === u.typed ? ref(choice.name) : v));
  }
  return mapValues(s.draft, change);
}

// The editor's draft back to values as typed, so a later change to the variables applies to it.
function unbake(s: ReviewState, baked: BrowserDraft): BrowserDraft {
  const change = new Map<string, (value: string) => string>();
  for (const [id, choice] of Object.entries(s.variables)) {
    if (!choice.kept) continue;
    for (const u of uses(s, id)) change.set(u.key, (v) => (v === ref(choice.name) ? u.typed : v));
  }
  return mapValues(baked, change);
}

// Why the current stage can't be left forward, or null.
export function stageProblem(s: ReviewState): string | null {
  if (STAGES[s.stage] === 'Name' && !s.workflowName.trim()) return 'Enter a name for the workflow.';
  if (STAGES[s.stage] === 'Variables') {
    for (const [, choice] of Object.entries(s.variables)) {
      if (!choice.kept) continue;
      const problem = variableProblem(choice.name);
      if (problem) return `${choice.name || 'A variable'}: ${problem}`;
    }
    const names = Object.values(s.variables)
      .filter((c) => c.kept)
      .map((c) => c.name);
    if (new Set(names).size < names.length) return 'Two variables have the same name.';
  }
  return null;
}

export function reviewReducer(s: ReviewState, a: ReviewAction): ReviewState {
  switch (a.type) {
    case 'next':
      return stageProblem(s) || s.stage >= STAGES.length - 1 ? s : { ...s, stage: s.stage + 1 };
    case 'back':
      return { ...s, stage: Math.max(0, s.stage - 1) };
    case 'name':
      return {
        ...s,
        ...(a.workflowName !== undefined ? { workflowName: a.workflowName } : {}),
        ...(a.stepName !== undefined ? { stepName: a.stepName } : {}),
      };
    case 'variable': {
      const current = s.variables[a.id];
      if (!current) return s;
      const kept = isLockedSecret(s, a.id) ? true : (a.kept ?? current.kept);
      return {
        ...s,
        variables: { ...s.variables, [a.id]: { kept, name: a.name ?? current.name } },
      };
    }
    case 'draft':
      return { ...s, draft: unbake(s, a.draft) };
    case 'extract':
      return { ...s, extracts: { ...s.extracts, [a.id]: a.kept } };
    case 'assertion':
      return { ...s, assertions: { ...s.assertions, [a.id]: a.kept } };
    case 'environment':
      return { ...s, environmentId: a.environmentId, secretChoices: {} };
    case 'secret':
      return { ...s, secretChoices: { ...s.secretChoices, [a.name]: a.save } };
  }
}

// The workflow to create. Kept assertions go after the action they were proposed for (or at the
// end, as they were when it was removed); kept extracts join the step's own. A secret variable
// is not saved in the workflow: an empty workflow variable would hide the environment's secret.
export function buildWorkflow(s: ReviewState, environmentId: string | null): CreateWorkflowRequest {
  const baked = bakedDraft(s);
  const actions: BrowserAction[] = baked.actions.map((a) => a.action);
  const keyIndex = (key: string | undefined) => baked.actions.findIndex((a) => a.key === key);
  const kept = s.review.assertions.filter((x) => s.assertions[x.id]);
  const placed = kept.map((x) => ({
    x,
    at: x.insertAfterIndex < 0 ? -1 : keyIndex(s.keys[x.insertAfterIndex]),
  }));
  const atEnd = placed.filter((p) => p.at < 0).map((p) => p.x.action);
  // From the last position back, so earlier insertions don't move later ones.
  for (const { x, at } of placed.filter((p) => p.at >= 0).sort((p, q) => q.at - p.at))
    actions.splice(at + 1, 0, x.action);
  const browser = browserFromDraft({
    ...baked,
    actions: [...actions, ...atEnd].map((action, i) => ({ key: String(i), action })),
    extracts: [
      ...baked.extracts,
      ...s.review.extracts
        .filter((e) => s.extracts[e.id])
        .map((e) => ({ key: e.id, extract: e.extract })),
    ],
  });
  const variables = s.review.variables.flatMap((v) => {
    const choice = s.variables[v.id];
    if (!choice?.kept || v.secret || v.value === null) return [];
    return [{ name: choice.name, value: v.value }];
  });
  const step = s.review.step;
  return {
    name: s.workflowName.trim(),
    description: '',
    tags: [],
    environmentId,
    variables,
    steps: [
      {
        id: step.id,
        name: s.stepName.trim() || 'Browser',
        type: 'browser',
        enabled: true,
        continueOnFailure: false,
        browser,
      },
    ],
  };
}
