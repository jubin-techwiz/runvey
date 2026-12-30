import {
  type BrowserAction,
  type BrowserActionLog,
  type BrowserPacing,
  type BrowserWaitUntil,
  HEALING_ACTIONS,
} from '@runvey/contracts';
import type { Locator, Page, Response } from 'playwright-core';
import { cleanErrorText } from './error-text.ts';
import { ActionFailed, withFallbacks } from './fallbacks.ts';
import { beforeAction, INTERACTIVE } from './pacing.ts';
import { CANCELLED, type RunBrowser } from './run-sessions.ts';
import { resolvePage, resolveTarget } from './targets.ts';

// The 16 browser actions, ported from Stitch. Errors keep Playwright's own message; the list
// runner prefixes it with the action ("Action #3 (click) failed: …").

export { ActionFailed };

export type BrowserRunState = {
  browser: RunBrowser;
  // The page-load event navigate and waitForNavigation wait for, unless the action sets one.
  waitUntil: BrowserWaitUntil;
  // The value to type into a page at pageUrl: secret markers resolve only on the environment's
  // own hosts (the browser step handler supplies it).
  resolveValue(raw: string, pageUrl: string): string;
  // Takes a screenshot and returns its number in the run.
  screenshot?(shot: { name?: string; fullPage?: boolean; page: Page }): Promise<number | undefined>;
  // A response wait started before the action that triggers it (see runActions).
  pendingResponse?: Promise<Response> | undefined;
};

export type ActionResult = { usedSelector?: string; attempts: number; detail?: string };

// fullMs: the action's whole timeout, for what follows once the element is found (a fallback is
// found with a short probe, but its click's response may be slow).
type State = { landed: boolean; detail?: string; fullMs: number };
type Of<T extends BrowserAction['type']> = Extract<BrowserAction, { type: T }>;

// The parts of a DOM element the page functions below read. The server has no DOM types.
type El = {
  tagName?: string;
  parentElement: El | null;
  getAttribute?(name: string): string | null;
  closest?(selector: string): El | null;
  disabled?: boolean;
  href?: string;
  ownerDocument: { location: { href: string } };
  style: { outline: string; outlineOffset: string };
};

const MAX_MESSAGE = 2000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (err: unknown) =>
  cleanErrorText(err instanceof Error ? err.message : String(err)).slice(0, MAX_MESSAGE);
const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ') || undefined;

// ---- one action

export async function runAction(
  action: BrowserAction,
  run: BrowserRunState,
  timeoutMs: number,
): Promise<ActionResult> {
  if (HEALING_ACTIONS.has(action.type) && 'selector' in action) {
    let detail: string | undefined;
    const ladder = await withFallbacks(
      { primary: action.selector, fallbacks: action.fallbackSelectors ?? [], timeoutMs },
      async (selector, ms) => {
        detail = await once({ ...action, selector } as BrowserAction, run, ms, timeoutMs);
      },
    );
    const all = joined(ladder.detail, detail);
    return {
      attempts: ladder.attempts,
      ...(ladder.usedSelector ? { usedSelector: ladder.usedSelector } : {}),
      ...(all ? { detail: all } : {}),
    };
  }
  const detail = await once(action, run, timeoutMs);
  return { attempts: 1, ...(detail ? { detail } : {}) };
}

async function once(
  action: BrowserAction,
  run: BrowserRunState,
  timeoutMs: number,
  fullMs = timeoutMs,
): Promise<string | undefined> {
  const state: State = { landed: false, fullMs: Math.max(fullMs, timeoutMs) };
  try {
    await perform(action, run, timeoutMs, state);
    return state.detail;
  } catch (err) {
    if (err instanceof ActionFailed) throw err;
    throw new ActionFailed(messageOf(err), state.landed);
  }
}

function perform(action: BrowserAction, run: BrowserRunState, ms: number, state: State) {
  switch (action.type) {
    case 'navigate':
      return navigate(action, run, ms);
    case 'click':
      return click(action, run, ms, state);
    case 'fill':
      return fill(action, run, ms);
    case 'type':
      return typeInto(action, run, ms, state);
    case 'select':
      return select(action, run, ms);
    case 'check':
      return resolveTarget(run, action.target).locator(action.selector).check({ timeout: ms });
    case 'uncheck':
      return resolveTarget(run, action.target).locator(action.selector).uncheck({ timeout: ms });
    case 'waitForSelector':
      return waitForSelector(action, run, ms, state);
    case 'waitForTimeout':
      // On the page, so closing the run's context (cancel) ends the wait.
      return run.browser.activePage.waitForTimeout(action.ms);
    case 'waitForNavigation':
      return resolvePage(run, action.target?.page).waitForLoadState(
        action.waitUntil ?? run.waitUntil,
        { timeout: ms },
      );
    case 'waitForResponse':
      return waitForResponse(action, run, ms);
    case 'waitForPopup':
      return waitForPopup(action, run, ms);
    case 'switchToPopup':
      return switchToPopup(action, run);
    case 'closePopup':
      return closePopup(action, run);
    case 'screenshot':
      return screenshot(action, run);
    case 'evaluate':
      return evaluate(action, run, ms);
  }
}

async function navigate(action: Of<'navigate'>, run: BrowserRunState, ms: number) {
  const raw = run.resolveValue(action.url, action.url);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`"${action.url}" isn't a full address. Start it with http:// or https://.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Browser steps open http and https pages only, not ${url.protocol} addresses.`);
  }
  await resolvePage(run, action.target?.page).goto(url.href, {
    waitUntil: action.waitUntil ?? run.waitUntil,
    timeout: ms,
  });
}

// ---- click

// Backdrops of Angular CDK, MUI, Bootstrap and Vuetify overlays, which can sit over the page
// after a menu closes and swallow the next click.
const BACKDROPS =
  '.cdk-overlay-backdrop.cdk-overlay-backdrop-showing, .MuiBackdrop-root:not([aria-hidden="true"]), ' +
  '.modal-backdrop.show, .v-overlay__scrim';

// Whether the element is part of an open menu, list box or overlay (then its backdrop belongs).
const insideOverlay = (el: El): boolean => {
  if (el.closest?.('.cdk-overlay-pane, .cdk-overlay-container')) return true;
  const role = el.getAttribute?.('role');
  if (role === 'menuitem' || role === 'option' || role === 'treeitem') return true;
  let node = el.parentElement;
  for (let depth = 0; node && node.tagName !== 'BODY' && depth < 6; depth += 1) {
    const r = node.getAttribute?.('role');
    if (r === 'menu' || r === 'listbox' || r === 'combobox' || r === 'tree') return true;
    if (node.getAttribute?.('aria-expanded') === 'true') return true;
    node = node.parentElement;
  }
  return false;
};

// Disabled, looked up on the nearest control: the click target may be a span in a button.
const isDisabled = (el: El): boolean => {
  let node: El | null = el;
  while (node?.tagName) {
    if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'].includes(node.tagName.toUpperCase())) break;
    node = node.parentElement;
  }
  const control = node ?? el;
  return (
    Boolean(control.disabled) ||
    String(control.getAttribute?.('aria-disabled') ?? '').toLowerCase() === 'true'
  );
};

const anchorHref = (el: El): string | null => {
  const a = el.tagName?.toUpperCase() === 'A' ? el : (el.closest?.('a') ?? null);
  return a?.href ? String(a.href) : null;
};

async function waitEnabled(el: Locator, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  do {
    if (!(await el.evaluate(isDisabled))) return true;
    await sleep(150);
  } while (Date.now() < deadline);
  return false;
}

async function dismissOverlays(page: Page): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    const backdrops = page.locator(BACKDROPS);
    if ((await backdrops.count()) === 0) return;
    await page.keyboard.press('Escape').catch(() => {});
    await backdrops
      .first()
      .click({ force: true, timeout: 500 })
      .catch(() => {});
    await sleep(100);
  }
  // Still there: remove the stale backdrops so they stop catching clicks.
  await page
    .locator(BACKDROPS)
    .evaluateAll((nodes: { remove(): void }[]) => {
      for (const n of nodes) n.remove();
    })
    .catch(() => {});
}

// "POST /api/orders" waits for that method; "/api/orders" for any.
function responseWait(page: Page, spec: string, ms: number) {
  const m = /^([A-Z]+)\s+(.+)$/.exec(spec);
  const method = m?.[1];
  const part = (m?.[2] ?? spec).trim();
  const promise = page.waitForResponse(
    (r) => r.url().includes(part) && (!method || r.request().method() === method),
    { timeout: ms },
  );
  promise.catch(() => {});
  return { promise, label: spec };
}

async function click(action: Of<'click'>, run: BrowserRunState, ms: number, state: State) {
  const target = resolveTarget(run, action.target);
  const el = target.locator(action.selector).first();
  await el.waitFor({ state: 'attached', timeout: ms });
  // Visible is best effort: the click reports the real problem.
  await el.waitFor({ state: 'visible', timeout: Math.min(ms, 5000) }).catch(() => {});

  if (!(await waitEnabled(el, ms))) {
    if (action.skipIfDisabled) {
      state.detail = `Skipped: "${action.selector}" stayed disabled, so the page was already as wanted.`;
      return;
    }
    throw new Error(`"${action.selector}" stayed disabled for ${ms} ms.`);
  }

  const inOverlay = await el.evaluate(insideOverlay).catch(() => false);
  if (!inOverlay) await dismissOverlays(target.page);

  // Listen before clicking, so a fast response isn't missed.
  const waitMs = state.fullMs;
  const waiting = action.awaitResponse
    ? responseWait(target.page, action.awaitResponse, waitMs)
    : null;

  try {
    await el.click({ timeout: ms });
  } catch (err) {
    if (messageOf(err).includes('intercepts pointer events')) {
      if (!inOverlay) await dismissOverlays(target.page);
      await el.click({ timeout: Math.min(ms, 5000) });
    } else if ((await el.count().catch(() => 0)) > 0) {
      // It's there but hidden again (a menu that closed between the wait and the click). A link
      // is opened directly; anything else gets one forced click.
      const href = await el.evaluate(anchorHref).catch(() => null);
      if (href && /^https?:/i.test(href)) {
        await target.page.goto(href, { waitUntil: run.waitUntil, timeout: ms });
      } else {
        await el.click({ force: true, timeout: 3000 }).catch(() => {
          throw err;
        });
      }
    } else {
      throw err;
    }
  }
  state.landed = true;

  if (waiting) {
    let res: Response;
    try {
      res = await waiting.promise;
    } catch (err) {
      throw new Error(
        `The click landed, but no "${waiting.label}" response came within ${waitMs} ms. ${messageOf(err)}`,
      );
    }
    state.detail = `matched ${res.request().method()} ${res.url()} → ${res.status()}`;
  }
}

// ---- typing

const ownerUrl = (el: Locator, ms: number) =>
  el.evaluate((e: El) => e.ownerDocument.location.href, undefined, { timeout: ms });

async function fill(action: Of<'fill'>, run: BrowserRunState, ms: number) {
  const el = resolveTarget(run, action.target).locator(action.selector);
  await el.waitFor({ state: 'attached', timeout: ms });
  const value = run.resolveValue(action.value, await ownerUrl(el, ms));
  await el.fill(value, { timeout: ms });
  // Blur, so validators that run on blur see the value.
  await el.blur().catch(() => {});
}

async function typeInto(action: Of<'type'>, run: BrowserRunState, ms: number, state: State) {
  const el = resolveTarget(run, action.target).locator(action.selector);
  await el.waitFor({ state: 'attached', timeout: ms });
  const value = run.resolveValue(action.value, await ownerUrl(el, ms));
  // Typing again after some keys went in would type them twice.
  state.landed = true;
  await el.pressSequentially(value, {
    timeout: ms,
    ...(action.delayMs !== undefined ? { delay: action.delayMs } : {}),
  });
  await el.blur().catch(() => {});
}

// ---- select

type SeenOption = { value: string; text: string };
type SelectEl = El & {
  options?: ArrayLike<{ value: string; text: string; label: string; textContent: string | null }>;
  selectedIndex: number;
  dispatchEvent(event: unknown): boolean;
  getBoundingClientRect?(): { width: number; height: number };
};

// Runs in the page: picks the option whose value or text matches, ignoring case, spaces and the
// "2: " prefix Angular puts on object values. Visible selects are tried first.
const pickOption = (els: SelectEl[], wanted: string) => {
  const norm = (s: string) =>
    s
      .trim()
      .replace(/^\d+:\s*/, '')
      .toLowerCase();
  const want = norm(wanted);
  const g = globalThis as unknown as {
    getComputedStyle(e: unknown): { display: string; visibility: string };
    Event: new (type: string, init: { bubbles: boolean; cancelable: boolean }) => unknown;
  };
  const visible = (e: SelectEl) => {
    const rect = e.getBoundingClientRect?.();
    const style = g.getComputedStyle(e);
    return (
      !!rect &&
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      !e.disabled
    );
  };
  const ordered = [...els.filter(visible), ...els.filter((e) => !visible(e))];
  const seen: { value: string; text: string }[] = [];
  for (const el of ordered) {
    const options = Array.from(el.options ?? []);
    for (const o of options) {
      seen.push({ value: o.value, text: (o.text || o.textContent || o.label || '').trim() });
    }
    const at = options.findIndex(
      (o) => norm(o.value) === want || norm(o.text || o.textContent || o.label || '') === want,
    );
    if (at >= 0) {
      el.selectedIndex = at;
      el.dispatchEvent(new g.Event('input', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new g.Event('change', { bubbles: true, cancelable: true }));
      return { ok: true, options: seen };
    }
  }
  return { ok: false, options: seen };
};

async function select(action: Of<'select'>, run: BrowserRunState, ms: number) {
  const target = resolveTarget(run, action.target);
  const all = target.locator(action.selector);
  const visible = target.locator(`${action.selector} >> visible=true`).first();
  const el = (await visible.count()) > 0 ? visible : all.first();
  await el.waitFor({ state: 'attached', timeout: ms });
  const value = run.resolveValue(action.value, await ownerUrl(el, ms));

  // Some forms load their options on focus or after a request: nudge the field, then poll.
  const nudge = async () => {
    await el.dispatchEvent('focus', {}, { timeout: 500 }).catch(() => {});
  };
  await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
  await el.focus({ timeout: 1000 }).catch(() => {});
  await nudge();

  const deadline = Date.now() + ms;
  let seen: SeenOption[] = [];
  for (let tries = 1; ; tries += 1) {
    const result = await all.evaluateAll(pickOption, value);
    if (result.ok) {
      // A dropdown can leave an overlay backdrop over the page; clear it.
      const backdrop = target.page.locator(BACKDROPS).first();
      if ((await backdrop.count().catch(() => 0)) > 0) await dismissOverlays(target.page);
      return;
    }
    seen = result.options;
    if (Date.now() + 500 > deadline) break;
    if (tries % 4 === 0) await nudge();
    await sleep(500);
  }
  const sample = seen
    .slice(0, 15)
    .map((o) => `${JSON.stringify(o.value)}→${JSON.stringify(o.text)}`)
    .join(', ');
  throw new Error(
    `Option "${action.value}" isn't in "${action.selector}" after ${ms} ms. ` +
      `Saw ${seen.length} option${seen.length === 1 ? '' : 's'}${sample ? `: ${sample}` : ''}.`,
  );
}

// ---- waits

async function waitForSelector(
  action: Of<'waitForSelector'>,
  run: BrowserRunState,
  ms: number,
  state: State,
) {
  try {
    await resolveTarget(run, action.target)
      .locator(action.selector)
      .first()
      .waitFor({ state: action.state ?? 'visible', timeout: ms });
  } catch (err) {
    // Toasts and spinners may not appear when nothing changed.
    if (!action.optional) throw err;
    state.detail = `Optional: "${action.selector}" didn't appear within ${ms} ms, so it was skipped.`;
  }
}

async function waitForResponse(action: Of<'waitForResponse'>, run: BrowserRunState, ms: number) {
  const pending = run.pendingResponse;
  if (pending) {
    run.pendingResponse = undefined;
    // Armed with no timeout before the action, so the wait counts from here: a click that
    // healed through its fallbacks may have taken longer than this wait allows.
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `page.waitForResponse: Timeout ${ms}ms exceeded while waiting for event "response"`,
            ),
          ),
        ms,
      );
    });
    try {
      await Promise.race([pending, expired]);
    } finally {
      clearTimeout(timer);
    }
    return;
  }
  await run.browser.activePage.waitForResponse((r) => r.url().includes(action.urlContains), {
    timeout: ms,
  });
}

const matching = (part?: string) => (p: Page) =>
  !part || p.url().toLowerCase().includes(part.toLowerCase());

// Waits until a page other than the active one is open (and its address contains urlContains).
// A popup the previous action already opened counts.
async function waitForPopup(action: Of<'waitForPopup'>, run: BrowserRunState, ms: number) {
  const deadline = Date.now() + ms;
  const wanted = matching(action.urlContains);
  for (;;) {
    const { pages, activePage } = run.browser;
    if (pages.some((p) => p !== activePage && wanted(p))) return;
    if (Date.now() > deadline) {
      throw new Error(
        `No popup opened within ${ms} ms${action.urlContains ? ` with "${action.urlContains}" in its address` : ''}.`,
      );
    }
    await sleep(100);
  }
}

async function switchToPopup(action: Of<'switchToPopup'>, run: BrowserRunState) {
  const page = [...run.browser.pages].reverse().find(matching(action.urlContains));
  if (!page) {
    throw new Error(
      `No open page${action.urlContains ? ` has "${action.urlContains}" in its address` : ' to switch to'}.`,
    );
  }
  run.browser.activePage = page;
  await page.bringToFront().catch(() => {});
}

// Closes the newest page that isn't the active one; nothing to close is fine.
async function closePopup(action: Of<'closePopup'>, run: BrowserRunState) {
  const wanted = matching(action.urlContains);
  const page = [...run.browser.pages]
    .reverse()
    .find((p) => p !== run.browser.activePage && wanted(p));
  if (!page) return;
  await page.close();
  run.browser.pages = run.browser.pages.filter((p) => p !== page);
}

// ---- passive

async function screenshot(action: Of<'screenshot'>, run: BrowserRunState) {
  await run.screenshot?.({
    page: resolvePage(run, action.target?.page),
    ...(action.name ? { name: action.name } : {}),
    ...(action.fullPage !== undefined ? { fullPage: action.fullPage } : {}),
  });
}

// The expression is the body of an async function in the page: it can await, and a throw fails
// the action.
// Page code can wait forever (a promise that never settles, a hung fetch), so it gets the
// action's timeout like any other action.
async function evaluate(action: Of<'evaluate'>, run: BrowserRunState, ms: number) {
  const frame = await resolveTarget(run, action.target).frame();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The JavaScript didn't finish within ${ms} ms.`)),
      ms,
    );
  });
  const running = frame.evaluate(`(async () => {\n${action.expression}\n})()`);
  running.catch(() => {});
  try {
    await Promise.race([running, expired]);
  } finally {
    clearTimeout(timer);
  }
}

// ---- a list of actions

export type RunActionsOptions = {
  pacing: BrowserPacing;
  // Each action's timeout unless it sets its own.
  timeoutMs: number;
  continueOnActionFailure: boolean;
  // Outline the element an interactive action acts on, for screenshots and the live view.
  highlight: boolean;
  signal?: AbortSignal;
  // Turns the action into the one that runs, just before it runs (secrets for the current page).
  prepare?(action: BrowserAction, index: number): BrowserAction;
  onStart?(index: number): void;
  // After a passed action: an optional screenshot's number.
  onPassed?(index: number): Promise<number | undefined>;
  // After a failed action: the failure screenshot's number.
  onFailure?(index: number): Promise<number | undefined>;
  onLogged?(entry: BrowserActionLog): void;
};

export type ActionsOutcome = { log: BrowserActionLog[]; error?: string };

const selectorOf = (action: BrowserAction) => ('selector' in action ? action.selector : undefined);

async function highlight(run: BrowserRunState, action: BrowserAction): Promise<void> {
  const selector = selectorOf(action);
  if (!selector) return;
  const target = 'target' in action ? action.target : undefined;
  await resolveTarget(run, target)
    .locator(selector)
    .first()
    .evaluate(
      (el: El) => {
        const before = el.style.outline;
        el.style.outline = '3px solid #2f6fdf';
        el.style.outlineOffset = '2px';
        setTimeout(() => {
          el.style.outline = before;
        }, 1200);
      },
      undefined,
      { timeout: 300 },
    )
    .catch(() => {});
}

// A response wait right after the action that causes it is started before that action runs, so a
// fast response can't come and go in between.
function armResponseWait(actions: readonly BrowserAction[], index: number, run: BrowserRunState) {
  const action = actions[index];
  const next = actions[index + 1];
  if (!action || !INTERACTIVE.has(action.type) || next?.type !== 'waitForResponse') return;
  // No timeout here (it would start before the action runs): waitForResponse applies it. A wait
  // that is never reached ends with its page, when the step's browser context closes.
  const pending = run.browser.activePage.waitForResponse(
    (r) => r.url().includes(next.urlContains),
    { timeout: 0 },
  );
  pending.catch(() => {});
  run.pendingResponse = pending;
}

export async function runActions(
  actions: readonly BrowserAction[],
  run: BrowserRunState,
  opts: RunActionsOptions,
): Promise<ActionsOutcome> {
  const log: BrowserActionLog[] = [];
  let error: string | undefined;
  const add = (entry: BrowserActionLog) => {
    log.push(entry);
    opts.onLogged?.(entry);
  };
  const skipRest = (from: number) => {
    for (let j = from; j < actions.length; j += 1) {
      const rest = actions[j];
      if (rest)
        add({ index: j, type: rest.type, status: 'skipped', durationMs: 0, startedAt: Date.now() });
    }
  };

  try {
    for (const [i, action] of actions.entries()) {
      if (opts.signal?.aborted) {
        error ??= CANCELLED;
        skipRest(i);
        break;
      }
      await beforeAction(actions, i, opts.pacing, run.browser.activePage);
      opts.onStart?.(i);
      if (opts.highlight && INTERACTIVE.has(action.type)) await highlight(run, action);

      const selector = selectorOf(action);
      const ms = ('timeoutMs' in action ? action.timeoutMs : undefined) ?? opts.timeoutMs;
      armResponseWait(actions, i, run);
      const startedAt = Date.now();
      try {
        const result = await runAction(opts.prepare ? opts.prepare(action, i) : action, run, ms);
        const shot = await opts.onPassed?.(i).catch(() => undefined);
        add({
          index: i,
          type: action.type,
          status: 'passed',
          durationMs: Date.now() - startedAt,
          startedAt,
          ...(selector ? { selector } : {}),
          ...(result.usedSelector ? { usedSelector: result.usedSelector } : {}),
          attempts: result.attempts,
          ...(result.detail ? { detail: result.detail } : {}),
          ...(shot ? { screenshot: shot } : {}),
        });
      } catch (err) {
        const message = messageOf(err);
        const shot = await opts.onFailure?.(i).catch(() => undefined);
        add({
          index: i,
          type: action.type,
          status: 'failed',
          durationMs: Date.now() - startedAt,
          startedAt,
          ...(selector ? { selector } : {}),
          error: message,
          ...(shot ? { screenshot: shot } : {}),
        });
        error ??= `Action #${i + 1} (${action.type}) failed: ${message}`;
        const soft =
          ('continueOnFailure' in action ? action.continueOnFailure : undefined) ??
          opts.continueOnActionFailure;
        if (soft) continue;
        skipRest(i + 1);
        break;
      }
    }
  } finally {
    run.pendingResponse = undefined;
  }
  return error ? { log, error } : { log };
}
