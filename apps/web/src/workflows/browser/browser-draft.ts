import {
  type BrowserAction,
  type BrowserActionType,
  type BrowserExtract,
  BrowserOperation,
  BrowserSettings,
  MAX_FALLBACKS,
} from '@runvey/contracts';

// A browser step as the editor holds it. Actions and extracts keep their contract shape (so a
// recorded field the editor doesn't show survives a save) plus a key for React; the step's
// timeout is typed in seconds.
export type ActionDraft = { key: string; action: BrowserAction };
export type ExtractDraft = { key: string; extract: BrowserExtract };
export type SettingsDraft = Omit<BrowserSettings, 'timeoutMs'> & { timeoutS: string };
export type BrowserDraft = {
  settings: SettingsDraft;
  actions: ActionDraft[];
  extracts: ExtractDraft[];
};

export { MAX_FALLBACKS };

const newKey = () => crypto.randomUUID().slice(0, 8);

export const ACTION_LABELS: Record<BrowserActionType, string> = {
  navigate: 'Go to',
  click: 'Click',
  fill: 'Fill',
  type: 'Type',
  select: 'Choose in',
  check: 'Tick',
  uncheck: 'Untick',
  waitForSelector: 'Wait for element',
  waitForTimeout: 'Wait',
  waitForNavigation: 'Wait for page load',
  waitForResponse: 'Wait for response',
  waitForPopup: 'Wait for popup',
  switchToPopup: 'Switch to popup',
  closePopup: 'Close popup',
  screenshot: 'Screenshot',
  evaluate: 'Run JavaScript',
};

export const EXTRACT_LABELS: Record<BrowserExtract['source'], string> = {
  response: 'Response',
  dom: 'Element on the page',
  url: 'Page URL',
  cookie: 'Cookie',
  localStorage: 'Local storage',
  sessionStorage: 'Session storage',
};

export const DEFAULT_SETTINGS: BrowserSettings = BrowserSettings.parse({});

export function draftFromBrowser(op: BrowserOperation): BrowserDraft {
  const { timeoutMs, ...rest } = op.settings;
  return {
    settings: { ...rest, timeoutS: timeoutMs === undefined ? '' : String(timeoutMs / 1000) },
    actions: op.actions.map((action) => ({ key: newKey(), action })),
    extracts: op.extracts.map((extract) => ({ key: newKey(), extract })),
  };
}

// Empty fallback lines are dropped, and so is the list once nothing is left in it.
function cleanAction(a: BrowserAction): BrowserAction {
  if (!('fallbackSelectors' in a) || a.fallbackSelectors === undefined) return a;
  const { fallbackSelectors, ...rest } = a;
  const kept = fallbackSelectors.filter((s) => s.trim());
  return (kept.length > 0 ? { ...rest, fallbackSelectors: kept } : rest) as BrowserAction;
}

// Optional extract fields left blank are left out.
function cleanExtract(e: BrowserExtract): BrowserExtract {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e)) {
    const optional = k === 'jsonPath' || k === 'regex' || k === 'attribute';
    if (optional && typeof v === 'string' && !v.trim()) continue;
    out[k] = v;
  }
  return out as BrowserExtract;
}

export function browserFromDraft(d: BrowserDraft): BrowserOperation {
  const { timeoutS, ...rest } = d.settings;
  const seconds = Number(timeoutS);
  return {
    settings: {
      ...rest,
      ...(timeoutS.trim() && Number.isFinite(seconds)
        ? { timeoutMs: Math.round(seconds * 1000) }
        : {}),
    },
    actions: d.actions.map((a) => cleanAction(a.action)),
    extracts: d.extracts.map((e) => cleanExtract(e.extract)),
  };
}

// The first thing that would stop the step saving, worded for the person:
// "action 2: Enter a selector." or "extract 1: Enter part of the response URL.".
export function browserProblem(d: BrowserDraft): string | null {
  const parsed = BrowserOperation.safeParse(browserFromDraft(d));
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  if (!issue) return null;
  const [group, index] = issue.path;
  const where =
    group === 'actions' && typeof index === 'number'
      ? `action ${index + 1}: `
      : group === 'extracts' && typeof index === 'number'
        ? `extract ${index + 1}: `
        : group === 'settings'
          ? 'settings: '
          : '';
  return `${where}${issue.message}`;
}

const LOCATED: ReadonlySet<BrowserActionType> = new Set([
  'click',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
  'waitForSelector',
]);
const WITH_VALUE: ReadonlySet<BrowserActionType> = new Set(['fill', 'type', 'select']);
const WITH_TARGET: ReadonlySet<BrowserActionType> = new Set([
  ...LOCATED,
  'navigate',
  'waitForNavigation',
  'screenshot',
  'evaluate',
]);

export const isLocated = (t: BrowserActionType) => LOCATED.has(t);
export const hasTarget = (t: BrowserActionType) => WITH_TARGET.has(t);

// The same action as another type, keeping what the two share (selector, fallbacks, value,
// URL, frame and page), so changing the type doesn't lose what was typed.
export function retype(a: BrowserAction, type: BrowserActionType): BrowserAction {
  const old = a as Record<string, unknown>;
  const str = (k: string) => (typeof old[k] === 'string' ? (old[k] as string) : '');
  const next: Record<string, unknown> = { type };
  if (LOCATED.has(type)) {
    next.selector = str('selector');
    if (Array.isArray(old.fallbackSelectors)) next.fallbackSelectors = old.fallbackSelectors;
    if (type !== 'waitForSelector' && typeof old.continueOnFailure === 'boolean')
      next.continueOnFailure = old.continueOnFailure;
    if (typeof old.timeoutMs === 'number') next.timeoutMs = old.timeoutMs;
  }
  if (WITH_VALUE.has(type)) next.value = str('value');
  if (type === 'navigate') next.url = str('url');
  if (type === 'waitForTimeout') next.ms = 1000;
  if (type === 'waitForResponse') next.urlContains = str('urlContains');
  if (type === 'evaluate') next.expression = str('expression');
  if (WITH_TARGET.has(type) && old.target) next.target = old.target;
  return next as BrowserAction;
}

// What a row shows: the verb, then where it acts.
export function actionTarget(a: BrowserAction): string {
  switch (a.type) {
    case 'navigate':
      return a.url;
    case 'waitForTimeout':
      return `${a.ms} ms`;
    case 'waitForResponse':
      return a.urlContains;
    case 'waitForPopup':
    case 'switchToPopup':
    case 'closePopup':
      return a.urlContains ?? '';
    case 'waitForNavigation':
      return a.waitUntil ?? '';
    case 'screenshot':
      return a.name ?? '';
    case 'evaluate':
      return a.expression.split('\n')[0] ?? '';
    default:
      return a.selector;
  }
}

export const actionLabel = (a: BrowserAction) =>
  `${ACTION_LABELS[a.type]} ${actionTarget(a)}`.trim();

export const newAction = (): ActionDraft => ({
  key: newKey(),
  action: { type: 'click', selector: '' },
});

export const newExtract = (): ExtractDraft => ({
  key: newKey(),
  extract: { variable: '', source: 'response', urlContains: '' },
});

// Switches an extract's source, keeping its variable name.
export function withSource(e: BrowserExtract, source: BrowserExtract['source']): BrowserExtract {
  const variable = e.variable;
  switch (source) {
    case 'response':
      return { variable, source, urlContains: '' };
    case 'cookie':
      return { variable, source, cookieName: '' };
    case 'localStorage':
    case 'sessionStorage':
      return { variable, source, key: '' };
    case 'url':
      return { variable, source };
    case 'dom':
      return { variable, source, selector: '' };
  }
}

export function newBrowser(hasBaseUrl: boolean): BrowserDraft {
  return draftFromBrowser({
    settings: DEFAULT_SETTINGS,
    actions: [{ type: 'navigate', url: hasBaseUrl ? '{{baseUrl}}' : 'https://example.com' }],
    extracts: [],
  });
}

// "3 actions · ends at shop.example": the host of the last page the step goes to.
export function browserSummary(d: BrowserDraft): string {
  const n = d.actions.length;
  const count = `${n} ${n === 1 ? 'action' : 'actions'}`;
  const last = d.actions.findLast((a) => a.action.type === 'navigate')?.action;
  if (last?.type !== 'navigate' || !last.url.trim()) return count;
  let where = last.url.trim();
  try {
    where = new URL(where).host || where;
  } catch {
    // a URL built from variables, such as {{baseUrl}}/shop, is shown as written
  }
  return `${count} · ends at ${where}`;
}
