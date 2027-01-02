import { z } from 'zod';
import { VariableName } from './environments.ts';

// Browser steps: a list of actions run in a headless Chromium (1280×800), then extracts. The
// action and extract shapes are Stitch's, so recorded flows and help articles carry over.

export const MAX_ACTIONS = 500;
export const MAX_FALLBACKS = 5;

const Selector = z.string().trim().min(1, 'Enter a selector.').max(2000);
// The longest value an action may type or choose.
export const MAX_VALUE_LENGTH = 10_000;
const Value = z.string().max(MAX_VALUE_LENGTH);
const TimeoutMs = z.number().int().min(100).max(300_000);

export const BrowserWaitUntil = z.enum(['load', 'domcontentloaded', 'networkidle']);
export type BrowserWaitUntil = z.infer<typeof BrowserWaitUntil>;

// instant: no settling or pauses; smart: settle before interactive actions; natural: settle and
// the recorded pause before each action.
export const BrowserPacing = z.enum(['instant', 'smart', 'natural']);
export type BrowserPacing = z.infer<typeof BrowserPacing>;

// Where an action acts: an iframe (CSS selector) and a page ('main', 'last-popup', or part of an
// open page's URL). Both default to the main page.
export const BrowserActionTarget = z
  .object({
    frame: z.string().trim().min(1).max(2000).optional(),
    page: z.string().trim().min(1).max(2000).optional(),
  })
  .meta({ id: 'BrowserActionTarget' });
export type BrowserActionTarget = z.infer<typeof BrowserActionTarget>;

// Fields of the actions that find an element by selector.
const Located = {
  selector: Selector,
  // Tried in order when the selector finds nothing.
  fallbackSelectors: z.array(Selector).max(MAX_FALLBACKS).optional(),
  // Log the failure and go on; the step still fails.
  continueOnFailure: z.boolean().optional(),
  // The recorded pause before this action, used with natural pacing.
  pauseBeforeMs: z.number().int().min(0).max(60_000).optional(),
  target: BrowserActionTarget.optional(),
  timeoutMs: TimeoutMs.optional(),
};

export const BrowserAction = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('navigate'),
      url: z.string().trim().min(1, 'Enter a URL.').max(8192),
      waitUntil: BrowserWaitUntil.optional(),
      target: BrowserActionTarget.optional(),
    }),
    z.object({
      type: z.literal('click'),
      ...Located,
      // Wait for a response whose URL contains this after the click.
      awaitResponse: z.string().trim().min(1).max(2000).optional(),
      skipIfDisabled: z.boolean().optional(),
    }),
    z.object({ type: z.literal('fill'), ...Located, value: Value }),
    z.object({
      type: z.literal('type'),
      ...Located,
      value: Value,
      delayMs: z.number().int().min(0).max(1000).optional(),
    }),
    z.object({ type: z.literal('select'), ...Located, value: Value }),
    z.object({ type: z.literal('check'), ...Located }),
    z.object({ type: z.literal('uncheck'), ...Located }),
    z.object({
      type: z.literal('waitForSelector'),
      selector: Selector,
      fallbackSelectors: z.array(Selector).max(MAX_FALLBACKS).optional(),
      target: BrowserActionTarget.optional(),
      timeoutMs: TimeoutMs.optional(),
      state: z.enum(['attached', 'visible', 'hidden']).optional(),
      // Not finding it doesn't fail the step.
      optional: z.boolean().optional(),
    }),
    z.object({ type: z.literal('waitForTimeout'), ms: z.number().int().min(0).max(300_000) }),
    z.object({
      type: z.literal('waitForNavigation'),
      waitUntil: BrowserWaitUntil.optional(),
      timeoutMs: TimeoutMs.optional(),
      target: BrowserActionTarget.optional(),
    }),
    z.object({
      type: z.literal('waitForResponse'),
      urlContains: z.string().trim().min(1).max(2000),
      timeoutMs: TimeoutMs.optional(),
    }),
    z.object({
      type: z.literal('waitForPopup'),
      urlContains: z.string().trim().min(1).max(2000).optional(),
      timeoutMs: TimeoutMs.optional(),
    }),
    z.object({
      type: z.literal('switchToPopup'),
      urlContains: z.string().trim().min(1).max(2000).optional(),
    }),
    z.object({
      type: z.literal('closePopup'),
      urlContains: z.string().trim().min(1).max(2000).optional(),
    }),
    z.object({
      type: z.literal('screenshot'),
      name: z.string().trim().min(1).max(200).optional(),
      fullPage: z.boolean().optional(),
      target: BrowserActionTarget.optional(),
    }),
    z.object({
      type: z.literal('evaluate'),
      expression: z.string().min(1).max(10_000),
      target: BrowserActionTarget.optional(),
    }),
  ])
  .meta({ id: 'BrowserAction' });
export type BrowserAction = z.infer<typeof BrowserAction>;
export type BrowserActionType = BrowserAction['type'];
export const BROWSER_ACTION_TYPES = [
  'navigate',
  'click',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
  'waitForSelector',
  'waitForTimeout',
  'waitForNavigation',
  'waitForResponse',
  'waitForPopup',
  'switchToPopup',
  'closePopup',
  'screenshot',
  'evaluate',
] as const satisfies readonly BrowserActionType[];

// The actions a fallback selector applies to (selector healing).
export const HEALING_ACTIONS: ReadonlySet<BrowserActionType> = new Set([
  'click',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
  'waitForSelector',
]);

export const BrowserExtract = z
  .discriminatedUnion('source', [
    z.object({
      variable: VariableName,
      source: z.literal('response'),
      urlContains: z.string().trim().min(1, 'Enter part of the response URL.').max(2000),
      jsonPath: z.string().trim().min(1).max(500).optional(),
      from: z.enum(['body', 'headers', 'status']).optional(),
    }),
    z.object({
      variable: VariableName,
      source: z.literal('cookie'),
      cookieName: z.string().trim().min(1).max(256),
    }),
    z.object({
      variable: VariableName,
      source: z.enum(['localStorage', 'sessionStorage']),
      key: z.string().min(1).max(1000),
    }),
    z.object({
      variable: VariableName,
      source: z.literal('url'),
      regex: z.string().min(1).max(1000).optional(),
    }),
    z.object({
      variable: VariableName,
      source: z.literal('dom'),
      selector: Selector,
      from: z.enum(['text', 'value']).optional(),
      attribute: z.string().trim().min(1).max(256).optional(),
      target: BrowserActionTarget.optional(),
    }),
  ])
  .meta({ id: 'BrowserExtract' });
export type BrowserExtract = z.infer<typeof BrowserExtract>;

export const BrowserSettings = z
  .object({
    // Each action's timeout unless it sets one; the server's default when unset.
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    waitUntil: BrowserWaitUntil.default('load'),
    captureScreenshotOnSuccess: z.boolean().default(false),
    recordNetwork: z.boolean().default(true),
    // Service workers can answer requests from a cache, so the server never sees them.
    serviceWorkers: z.enum(['allow', 'block']).default('block'),
    continueOnActionFailure: z.boolean().default(false),
    pacing: BrowserPacing.default('smart'),
    highlightActions: z.boolean().default(true),
    // A screenshot after every action, for the filmstrip. Pictures can't hide secrets.
    captureActionScreenshots: z.boolean().default(false),
  })
  .meta({ id: 'BrowserSettings' });
export type BrowserSettings = z.infer<typeof BrowserSettings>;

export const BrowserOperation = z
  .object({
    settings: BrowserSettings.default(BrowserSettings.parse({})),
    actions: z.array(BrowserAction).max(MAX_ACTIONS, `Use at most ${MAX_ACTIONS} actions.`),
    extracts: z.array(BrowserExtract).max(50).default([]),
  })
  .meta({ id: 'BrowserOperation' });
export type BrowserOperation = z.infer<typeof BrowserOperation>;

// ---- results

export const BrowserActionLog = z
  .object({
    index: z.number().int().nonnegative(),
    type: z.enum(BROWSER_ACTION_TYPES),
    status: z.enum(['passed', 'failed', 'skipped']),
    durationMs: z.number().int().nonnegative(),
    // Epoch milliseconds, to line actions up with network entries.
    startedAt: z.number().int().nonnegative(),
    selector: z.string().optional(),
    // The selector that matched, when a fallback did.
    usedSelector: z.string().optional(),
    // How many times the selectors were tried (1: the selector matched first time).
    attempts: z.number().int().positive().optional(),
    error: z.string().optional(),
    // This run's screenshot number.
    screenshot: z.number().int().positive().optional(),
    detail: z.string().optional(),
  })
  .meta({ id: 'BrowserActionLog' });
export type BrowserActionLog = z.infer<typeof BrowserActionLog>;

export const NETWORK_BODY_BYTES = 50 * 1024;

export const BrowserNetworkEntry = z
  .object({
    url: z.string(),
    method: z.string(),
    status: z.number().int().optional(),
    // Bodies are kept up to 50 KB each, with secrets hidden.
    requestBody: z.string().optional(),
    requestTruncated: z.boolean().optional(),
    responseBody: z.string().optional(),
    responseTruncated: z.boolean().optional(),
    requestHeaders: z.record(z.string(), z.string()).optional(),
    responseHeaders: z.record(z.string(), z.string()).optional(),
    // From sending the request to its response.
    timeMs: z.number().nonnegative(),
    // Epoch milliseconds when the request was sent.
    startedAt: z.number().int().nonnegative(),
    // fetch, xhr, document, script, image…
    resourceType: z.string().optional(),
    // Cookie names only, never values.
    cookies: z.object({ sent: z.array(z.string()), set: z.array(z.string()) }).optional(),
  })
  .meta({ id: 'BrowserNetworkEntry' });
export type BrowserNetworkEntry = z.infer<typeof BrowserNetworkEntry>;

export const BrowserConsoleEntry = z
  .object({ level: z.enum(['log', 'info', 'warn', 'error', 'debug']), text: z.string() })
  .meta({ id: 'BrowserConsoleEntry' });
export type BrowserConsoleEntry = z.infer<typeof BrowserConsoleEntry>;

export const BrowserScreenshot = z
  .object({
    // Served by GET /runs/:id/screenshots/:n.
    n: z.number().int().positive(),
    name: z.string(),
    actionIndex: z.number().int().nonnegative().nullable(),
    kind: z.enum(['action', 'failure', 'final', 'named']),
  })
  .meta({ id: 'BrowserScreenshot' });
export type BrowserScreenshot = z.infer<typeof BrowserScreenshot>;

export const BrowserStepResult = z
  .object({
    finalUrl: z.string(),
    actions: z.array(BrowserActionLog),
    network: z.array(BrowserNetworkEntry),
    // Entries past the per-step limit that weren't kept.
    networkDropped: z.number().int().nonnegative(),
    console: z.array(BrowserConsoleEntry),
    screenshots: z.array(BrowserScreenshot),
    // The page's accessibility snapshot when an action failed (form values masked). Absent on
    // passing steps and on runs stored before M4b.
    failureSnapshot: z.string().optional(),
  })
  .meta({ id: 'BrowserStepResult' });
export type BrowserStepResult = z.infer<typeof BrowserStepResult>;
