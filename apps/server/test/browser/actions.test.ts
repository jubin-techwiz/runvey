import { BrowserAction } from '@runvey/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ActionFailed,
  type BrowserRunState,
  runAction,
  runActions,
} from '../../src/browser/actions.ts';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { RunSessions } from '../../src/browser/run-sessions.ts';
import { settle } from '../../src/browser/settle.ts';
import { resolveTarget } from '../../src/browser/targets.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebApp, type WebApp } from '../fixtures/web-app.ts';

// Real headless Chromium against the fixture pages in test/fixtures/web-app.ts.

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});
const quiet = { info() {}, warn() {}, error() {} };

let app: WebApp;
let pool: BrowserPool;
let sessions: RunSessions;
let runs = 0;
const opened: string[] = [];

beforeAll(async () => {
  app = await startWebApp();
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: quiet });
  sessions = new RunSessions(pool, { max: 8 });
});
// Each test's context closes after it, as a run's does.
afterEach(async () => {
  await Promise.all(opened.splice(0).map((id) => sessions.release(id)));
});
afterAll(async () => {
  await pool.close();
  await app.close();
});

const a = (action: unknown): BrowserAction => BrowserAction.parse(action);

async function open(path: string): Promise<BrowserRunState & { shots: string[] }> {
  const runId = `run-${++runs}`;
  opened.push(runId);
  const browser = await sessions.acquire(runId, new AbortController().signal);
  await browser.activePage.goto(`${app.url}${path}`);
  const shots: string[] = [];
  return {
    browser,
    waitUntil: 'load',
    resolveValue: (raw) => raw,
    screenshot: async ({ name }) => {
      shots.push(name ?? 'screenshot');
      return shots.length;
    },
    shots,
  };
}

const text = (run: BrowserRunState, selector: string) =>
  run.browser.activePage.locator(selector).textContent();

describe('browser actions', () => {
  it('each action type works on the fixture pages', async () => {
    const run = await open('/');
    const go = (action: unknown, timeoutMs = 5000) => runAction(a(action), run, timeoutMs);

    await go({ type: 'navigate', url: `${app.url}/login` });
    expect(run.browser.activePage.url()).toBe(`${app.url}/login`);
    await go({ type: 'waitForNavigation' });

    await go({ type: 'fill', selector: '#email', value: 'ada@example.com' });
    await go({ type: 'type', selector: '#password', value: 'pass-word', delayMs: 0 });
    // By the option's text, ignoring case and spaces.
    await go({ type: 'select', selector: '#plan', value: ' pro PLAN ' });
    await go({ type: 'check', selector: '#terms' });
    const page = run.browser.activePage;
    expect(await page.locator('#password').inputValue()).toBe('pass-word');
    expect(await page.locator('#plan').inputValue()).toBe('pro');
    expect(await page.locator('#terms').isChecked()).toBe(true);
    await go({ type: 'uncheck', selector: '#terms' });
    expect(await page.locator('#terms').isChecked()).toBe(false);

    await go({ type: 'click', selector: '#sign-in' });
    await go({ type: 'waitForSelector', selector: '#out:has-text("Signed in")' });
    expect(await text(run, '#out')).toBe('Signed in as ada@example.com');

    // Inside an iframe.
    await go({ type: 'fill', selector: '#card-number', value: '4242', target: { frame: '#card' } });
    expect(await page.frameLocator('#card').locator('#card-number').inputValue()).toBe('4242');

    // A click that waits for the response it causes.
    const loaded = await go({ type: 'click', selector: '#load', awaitResponse: 'GET /api/slow' });
    expect(loaded.detail).toMatch(/GET .*\/api\/slow → 200/);
    await go({ type: 'waitForSelector', selector: '#loaded:has-text("Loaded")' });

    await go({ type: 'waitForTimeout', ms: 10 });
    await go({ type: 'evaluate', expression: "document.title = 'Changed by a test'" });
    expect(await page.title()).toBe('Changed by a test');
    // An expression can await, and a throw fails the action.
    await go({ type: 'evaluate', expression: 'await new Promise((r) => setTimeout(r, 10));' });
    await expect(
      go({ type: 'evaluate', expression: "throw new Error('Total is wrong')" }),
    ).rejects.toThrow(/Total is wrong/);

    await go({ type: 'screenshot', name: 'signed-in' });
    expect(run.shots).toEqual(['signed-in']);

    // A missing optional element passes and says so.
    const optional = await go(
      { type: 'waitForSelector', selector: '#toast', optional: true, timeoutMs: 300 },
      300,
    );
    expect(optional.detail).toMatch(/#toast/);
  });

  it('a navigate to a non-web address is refused', async () => {
    const run = await open('/');
    await expect(
      runAction(a({ type: 'navigate', url: 'file:///etc/hosts' }), run, 2000),
    ).rejects.toThrow(/http/);
  });

  it('a fallback selector rescues a changed page and is recorded', async () => {
    const run = await open('/changed');
    const result = await runAction(
      a({
        type: 'click',
        selector: '#pay-button',
        fallbackSelectors: ['#pay', '[data-test=pay]'],
      }),
      run,
      1000,
    );
    expect(result.usedSelector).toBe('[data-test=pay]');
    expect(result.attempts).toBe(3);
    expect(result.detail).toMatch(/fallback selector 2/i);
    expect(await text(run, '[data-test=pay]')).toBe('Paid');
  });

  it('the whole ladder is retried once after a short wait', async () => {
    const run = await open('/late');
    // The first try gives up at 0.5 s; the button appears at 1.5 s; the retry finds it.
    const result = await runAction(a({ type: 'click', selector: '#late' }), run, 500);
    expect(result.usedSelector).toBeUndefined();
    expect(result.attempts).toBe(2);
    expect(await text(run, '#late')).toBe('Clicked');
  });

  it('a landed click is never retried', async () => {
    const run = await open('/hang');
    const failure = await runAction(
      a({
        type: 'click',
        selector: '#submit',
        fallbackSelectors: ['button'],
        awaitResponse: 'POST /api/hang',
      }),
      run,
      1000,
    ).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ActionFailed);
    expect((failure as ActionFailed).landed).toBe(true);
    expect((failure as ActionFailed).message).toMatch(/response/i);
    // Wait past the ladder's retry: the button was still clicked once.
    await new Promise((r) => setTimeout(r, 1800));
    expect(await text(run, '#count')).toBe('1');
  });

  it('waitForPopup and switchToPopup move the active page', async () => {
    const run = await open('/login');
    const login = run.browser.activePage;
    await runAction(a({ type: 'click', selector: '#open-help' }), run, 5000);
    await runAction(a({ type: 'waitForPopup', urlContains: '/HELP' }), run, 5000);
    expect(run.browser.activePage).toBe(login);
    expect(resolveTarget(run, { page: 'last-popup' }).page.url()).toContain('/help');

    await runAction(a({ type: 'switchToPopup', urlContains: 'help' }), run, 5000);
    expect(run.browser.activePage.url()).toContain('/help');
    await runAction(a({ type: 'waitForSelector', selector: 'h1' }), run, 5000);
    expect(resolveTarget(run, { page: 'login' }).page).toBe(login);

    // Closes the page that isn't active.
    await runAction(a({ type: 'closePopup' }), run, 5000);
    expect(run.browser.pages).toHaveLength(1);
    expect(run.browser.activePage.url()).toContain('/help');
    // Nothing else to close: no error.
    await runAction(a({ type: 'closePopup' }), run, 5000);

    await expect(
      runAction(a({ type: 'switchToPopup', urlContains: 'nowhere' }), run, 5000),
    ).rejects.toThrow(/nowhere/);
    await expect(
      runAction(a({ type: 'waitForPopup', urlContains: 'never' }), run, 300),
    ).rejects.toThrow(/never/);
  });

  it('select reports the options it saw when the value is missing', async () => {
    const run = await open('/login');
    const started = Date.now();
    const failure = await runAction(
      a({ type: 'select', selector: '#plan', value: 'Enterprise', fallbackSelectors: ['select'] }),
      run,
      1200,
    ).then(
      () => {
        throw new Error('the select should fail');
      },
      (err: unknown) => err as ActionFailed,
    );
    expect(failure.message).toMatch(/"Enterprise"/);
    expect(failure.message).toMatch(/3 option/);
    expect(failure.message).toMatch(/"basic"/);
    expect(failure.message).toMatch(/"Pro plan"/);
    // The element was found, so no fallback or retry ran.
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('a click waits for a disabled button, or skips it when told to', async () => {
    const run = await open('/login');
    const page = run.browser.activePage;
    await page.evaluate("document.querySelector('#sign-in').disabled = true");
    const skipped = await runAction(
      a({ type: 'click', selector: '#sign-in', skipIfDisabled: true }),
      run,
      500,
    );
    expect(skipped.detail).toMatch(/disabled/);
    await expect(runAction(a({ type: 'click', selector: '#sign-in' }), run, 500)).rejects.toThrow(
      /disabled/,
    );
  });
});

describe('a list of actions', () => {
  it('a failed action stops the list and the rest are skipped', async () => {
    const run = await open('/login');
    const failed: number[] = [];
    const result = await runActions(
      [
        a({ type: 'fill', selector: '#email', value: 'ada@example.com' }),
        a({ type: 'click', selector: '#missing' }),
        a({ type: 'click', selector: '#sign-in' }),
      ],
      run,
      {
        pacing: 'instant',
        timeoutMs: 300,
        continueOnActionFailure: false,
        highlight: false,
        onFailure: async (index) => {
          failed.push(index);
          return 7;
        },
      },
    );
    expect(result.log.map((l) => l.status)).toEqual(['passed', 'failed', 'skipped']);
    expect(result.error).toMatch(/^Action #2 \(click\) failed: /);
    expect(result.log[1]?.screenshot).toBe(7);
    expect(result.log[1]?.selector).toBe('#missing');
    expect(failed).toEqual([1]);
  });

  it('continueOnFailure goes on, and the list still fails', async () => {
    const run = await open('/login');
    const result = await runActions(
      [
        a({ type: 'click', selector: '#missing', continueOnFailure: true }),
        a({ type: 'fill', selector: '#email', value: 'ada@example.com' }),
      ],
      run,
      { pacing: 'instant', timeoutMs: 300, continueOnActionFailure: false, highlight: true },
    );
    expect(result.log.map((l) => l.status)).toEqual(['failed', 'passed']);
    expect(result.error).toMatch(/^Action #1 \(click\) failed/);
  });

  it('a waitForResponse after a click catches a fast response', async () => {
    const run = await open('/login');
    const result = await runActions(
      [
        a({ type: 'click', selector: '#load' }),
        a({ type: 'waitForResponse', urlContains: '/api/slow' }),
      ],
      run,
      { pacing: 'instant', timeoutMs: 5000, continueOnActionFailure: false, highlight: true },
    );
    expect(result.error).toBeUndefined();
    expect(result.log.map((l) => l.status)).toEqual(['passed', 'passed']);
  });

  it('a response wait after a click that heals counts from the click, not from before it', async () => {
    const run = await open('/login');
    const result = await runActions(
      [
        // The primary waits out the action timeout (2.5 s) before the fallback clicks.
        a({ type: 'click', selector: '#gone', fallbackSelectors: ['#load'] }),
        a({ type: 'waitForResponse', urlContains: '/api/slow', timeoutMs: 1000 }),
      ],
      run,
      { pacing: 'instant', timeoutMs: 2500, continueOnActionFailure: false, highlight: false },
    );
    expect(result.error).toBeUndefined();
    expect(result.log.map((l) => l.status)).toEqual(['passed', 'passed']);
    expect(result.log[0]?.usedSelector).toBe('#load');
  });

  it('a click healed by a fallback waits the whole timeout for its response', async () => {
    const run = await open('/slow-save');
    const result = await runActions(
      [
        a({
          type: 'click',
          selector: '#save',
          fallbackSelectors: ['[data-test="save"]'],
          awaitResponse: 'POST /api/slower',
        }),
      ],
      run,
      { pacing: 'instant', timeoutMs: 4000, continueOnActionFailure: false, highlight: false },
    );
    expect(result.error).toBeUndefined();
    expect(result.log[0]).toMatchObject({ status: 'passed', usedSelector: '[data-test="save"]' });
  });

  it('a response wait after a click still times out when nothing answers', async () => {
    const run = await open('/login');
    const result = await runActions(
      [
        a({ type: 'click', selector: '#load' }),
        a({ type: 'waitForResponse', urlContains: '/api/never', timeoutMs: 1000 }),
      ],
      run,
      { pacing: 'instant', timeoutMs: 2500, continueOnActionFailure: false, highlight: false },
    );
    expect(result.error).toMatch(
      /^Action #2 \(waitForResponse\) failed: .*Timeout 1000ms exceeded/,
    );
  });

  it('Run JavaScript that never finishes times out', async () => {
    const run = await open('/login');
    const result = await runActions(
      [a({ type: 'evaluate', expression: 'await new Promise(() => {})' })],
      run,
      { pacing: 'instant', timeoutMs: 1500, continueOnActionFailure: false, highlight: false },
    );
    expect(result.error).toMatch(/^Action #1 \(evaluate\) failed: .*1500 ms/);
  });

  it('settle never fails an action', async () => {
    const run = await open('/long-poll');
    const started = Date.now();
    const result = await runActions(
      [a({ type: 'click', selector: '#go' }), a({ type: 'click', selector: '#go' })],
      run,
      { pacing: 'smart', timeoutMs: 5000, continueOnActionFailure: false, highlight: false },
    );
    expect(result.error).toBeUndefined();
    // The full settle gives up at its 5 s cap.
    expect(Date.now() - started).toBeLessThan(9000);
    // On a closed page it returns at once.
    const page = await run.browser.context.newPage();
    await page.close();
    await settle(page, 'full');
  });

  it('natural pacing waits pauseBeforeMs, instant does not', async () => {
    const actions = [
      a({ type: 'fill', selector: '#email', value: 'ada@example.com' }),
      a({ type: 'fill', selector: '#password', value: 'pass-word', pauseBeforeMs: 900 }),
    ];
    const gap = async (pacing: 'natural' | 'instant') => {
      const run = await open('/login');
      const { log } = await runActions(actions, run, {
        pacing,
        timeoutMs: 5000,
        continueOnActionFailure: false,
        highlight: false,
      });
      const [first, second] = log;
      if (!first || !second) throw new Error('two actions expected');
      return second.startedAt - (first.startedAt + first.durationMs);
    };
    expect(await gap('natural')).toBeGreaterThanOrEqual(900);
    expect(await gap('instant')).toBeLessThan(500);
  });
});
