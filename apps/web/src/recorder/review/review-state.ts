import {
  type BrowserAction,
  type BrowserExtract,
  type CreateWorkflowRequest,
  type Environment,
  type ImproveEdit,
  MAX_FALLBACKS,
  matchWebApp,
  type RecordingReview,
  toWebAppValue,
  VariableName,
  type WebApp,
} from '@runvey/contracts';
import {
  type ActionDraft,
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
  // The actions as sent for AI suggestions (as shown), and the keys AI edits have touched since.
  ai: { sent: ActionDraft[]; touched: string[] } | null;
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
  | { type: 'secret'; name: string; save: boolean }
  | { type: 'aiSent'; sent: ActionDraft[] }
  | { type: 'aiEdit'; edit: ImproveEdit };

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
    ai: null,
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
// environment's base URL host, one of its trusted hosts or a web app's. The server decides; this
// only warns.
export function hostCovered(
  startUrl: string,
  env: Pick<Environment, 'baseUrl' | 'trustedHosts' | 'webApps'>,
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
  return [env.baseUrl, ...env.trustedHosts, ...env.webApps.map((w) => w.url)].some(matches);
}

// The web app the recording's start URL belongs to in the environment, or null.
export function startWebApp(
  startUrl: string,
  env: Pick<Environment, 'webApps'> | null,
): WebApp | null {
  if (!env) return null;
  const m = matchWebApp(startUrl, env.webApps);
  return m ? (env.webApps.find((w) => w.name === m.name) ?? null) : null;
}

// Every recorded URL under the web app written with its name ({{shop}}/cart): Go to URLs and
// each "URL contains" of a wait, a popup or a response extract. Other values are left alone.
export function withWebApp<T extends { actions: BrowserAction[]; extracts: BrowserExtract[] }>(
  browser: T,
  app: WebApp | null,
): T {
  if (!app) return browser;
  const name = (v: string) => toWebAppValue(v, [app]);
  return {
    ...browser,
    actions: browser.actions.map((a) =>
      a.type === 'navigate'
        ? { ...a, url: name(a.url) }
        : 'urlContains' in a && typeof a.urlContains === 'string'
          ? ({ ...a, urlContains: name(a.urlContains) } as BrowserAction)
          : a,
    ),
    extracts: browser.extracts.map((e) =>
      e.source === 'response' ? { ...e, urlContains: name(e.urlContains) } : e,
    ),
  };
}

const URL_WHERE: Partial<Record<BrowserAction['type'], string>> = {
  navigate: 'Go to',
  waitForResponse: 'Wait for response',
  waitForPopup: 'Wait for popup',
  switchToPopup: 'Switch to popup',
  closePopup: 'Close popup',
};

// The full addresses the workflow will hold, where each is and how it's saved under the web app
// (null: as recorded). Relative values such as /api/session never name a web app, so they're left out.
export type RecordedUrl = { key: string; where: string; recorded: string; saved: string | null };

export function recordedUrls(s: ReviewState, app: WebApp | null): RecordedUrl[] {
  const step = buildWorkflow(s, null).steps[0];
  if (step?.type !== 'browser') return [];
  const found: { key: string; where: string; value: string }[] = [];
  let first = true;
  for (const [i, a] of step.browser.actions.entries()) {
    const where = URL_WHERE[a.type];
    const value =
      a.type === 'navigate'
        ? a.url
        : 'urlContains' in a
          ? (a.urlContains as string | undefined)
          : undefined;
    if (!where || value === undefined) continue;
    found.push({
      key: `a${i}`,
      where: a.type === 'navigate' && first ? 'Start URL' : where,
      value,
    });
    if (a.type === 'navigate') first = false;
  }
  for (const [i, e] of step.browser.extracts.entries())
    if (e.source === 'response')
      found.push({ key: `e${i}`, where: 'Extract from response', value: e.urlContains });
  return found
    .filter((f) => /^https?:\/\//i.test(f.value))
    .map((f) => {
      const saved = app ? toWebAppValue(f.value, [app]) : f.value;
      return { ...f, recorded: f.value, saved: saved === f.value ? null : saved };
    });
}

const TIER_LABELS = new Set([
  'www',
  'app',
  'qa',
  'dev',
  'test',
  'staging',
  'stage',
  'uat',
  'local',
  'prod',
  'preprod',
  'sandbox',
]);

// A web app name from the address: the first host label that isn't a tier or www
// (qa.shop.example gives shop), as a variable name.
export function suggestWebAppName(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'app';
  }
  const labels = host.split('.');
  const label =
    labels.slice(0, -1).find((l) => !TIER_LABELS.has(l) && /^[a-z]/.test(l)) ?? labels[0] ?? '';
  const name = label
    .replace(/-+([a-z0-9])/g, (_, c: string) => c.toUpperCase())
    .replace(/[^A-Za-z0-9_]/g, '');
  return /^[A-Za-z_]/.test(name) ? name : 'app';
}

// Why a new web app can't have this name in the environment, or null.
export function webAppNameProblem(
  name: string,
  env: Pick<Environment, 'name' | 'variables' | 'apis' | 'webApps'>,
): string | null {
  const problem = variableProblem(name);
  if (problem) return problem;
  const lower = name.toLowerCase();
  const variables = [...env.variables, ...env.apis.flatMap((a) => a.variables)];
  if (variables.some((v) => v.name.toLowerCase() === lower))
    return `A variable and a web app can't both be called ${name}.`;
  if (env.webApps.some((w) => w.name.toLowerCase() === lower))
    return `${env.name} already has a web app called ${name}.`;
  return null;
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
    case 'aiSent':
      return { ...s, ai: { sent: a.sent, touched: [] } };
    case 'aiEdit':
      return applyImproveEdit(s, a.edit);
  }
}

// --- AI suggestions: edits to the actions, by their index in the list that was sent ---

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );

// Whether the actions changed by hand since they were sent: an untouched action edited, removed
// or added. Accepted AI edits don't count, so the rest of the suggestions still apply.
export function aiSuggestionsStale(s: ReviewState, sent: ActionDraft[]): boolean {
  const touched = new Set(s.ai?.touched ?? []);
  const now = new Map(bakedDraft(s).actions.map((a) => [a.key, a.action]));
  for (const a of sent) {
    if (touched.has(a.key)) continue;
    const current = now.get(a.key);
    if (!current || stable(current) !== stable(a.action)) return true;
  }
  const sentKeys = new Set(sent.map((a) => a.key));
  for (const key of now.keys()) if (!sentKeys.has(key) && !touched.has(key)) return true;
  return false;
}

const aiKey = () => `ai-${crypto.randomUUID().slice(0, 8)}`;

// One AI edit made to the draft, or the state unchanged when the edit is stale or points at an
// action that isn't there. Pure.
export function applyImproveEdit(s: ReviewState, e: ImproveEdit): ReviewState {
  const ai = s.ai;
  if (!ai || aiSuggestionsStale(s, ai.sent)) return s;
  const actions = s.draft.actions;
  const keyAt = (i: number) => ai.sent[i]?.key;
  const at = (key: string | undefined) => (key ? actions.findIndex((a) => a.key === key) : -1);
  const done = (next: ActionDraft[], keys: string[]): ReviewState => ({
    ...s,
    draft: { ...s.draft, actions: next },
    ai: { ...ai, touched: [...ai.touched, ...keys] },
  });

  switch (e.kind) {
    case 'remove': {
      const keys = e.indexes.map(keyAt);
      if (keys.some((k) => at(k) === -1)) return s;
      const drop = new Set(keys as string[]);
      return done(
        actions.filter((a) => !drop.has(a.key)),
        [...drop],
      );
    }
    case 'merge': {
      const keys = [...new Set(e.indexes.map(keyAt))];
      const positions = keys.map(at);
      if (keys.length < 2 || positions.some((p) => p === -1)) return s;
      // The last one holds the final value; it takes the first one's place.
      const first = Math.min(...positions);
      const kept = actions[Math.max(...positions)];
      if (!kept) return s;
      const group = new Set(keys as string[]);
      const next = actions.flatMap((a, i) => (i === first ? [kept] : group.has(a.key) ? [] : [a]));
      return done(next, keys as string[]);
    }
    case 'replace-selector': {
      const key = keyAt(e.index);
      const i = at(key);
      const item = actions[i];
      if (!key || !item || !('selector' in item.action)) return s;
      const old = item.action.selector;
      const rest = (item.action.fallbackSelectors ?? []).filter(
        (f) => f !== e.selector && f !== old,
      );
      const action = {
        ...item.action,
        selector: e.selector,
        fallbackSelectors: [old, ...rest].slice(0, MAX_FALLBACKS),
      };
      return done(
        actions.map((a, j) => (j === i ? { ...a, action } : a)),
        [key],
      );
    }
    case 'add-action': {
      const i = at(keyAt(e.after));
      if (i === -1) return s;
      const added: ActionDraft = { key: aiKey(), action: e.action };
      return done([...actions.slice(0, i + 1), added, ...actions.slice(i + 1)], [added.key]);
    }
  }
}

// The workflow to create. Kept assertions go after the action they were proposed for (or at the
// end, as they were when it was removed); kept extracts join the step's own. A secret variable
// is not saved in the workflow: an empty workflow variable would hide the environment's secret.
//
// With the web app the start URL belongs to, every recorded URL under it is saved by its name.
export function buildWorkflow(
  s: ReviewState,
  environmentId: string | null,
  app: WebApp | null = null,
): CreateWorkflowRequest {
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
  const recorded = browserFromDraft({
    ...baked,
    actions: [...actions, ...atEnd].map((action, i) => ({ key: String(i), action })),
    extracts: [
      ...baked.extracts,
      ...s.review.extracts
        .filter((e) => s.extracts[e.id])
        .map((e) => ({ key: e.id, extract: e.extract })),
    ],
  });
  const browser = withWebApp(recorded, app);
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
