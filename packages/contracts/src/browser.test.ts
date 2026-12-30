import { describe, expect, it } from 'vitest';
import { ApiDraft } from './api-drafts.ts';
import { BrowserAction, BrowserOperation } from './browser.ts';
import { maskTyped, PASSWORD_MASK, RecordedEvent } from './recordings.ts';
import { RunStep } from './runs.ts';
import { WorkflowStep } from './tests.ts';

const EVERY_ACTION: BrowserAction[] = [
  { type: 'navigate', url: '{{baseUrl}}/shop', waitUntil: 'load', target: { page: 'main' } },
  {
    type: 'click',
    selector: 'role=button[name="Pay now"]',
    fallbackSelectors: ['[data-test="pay"]'],
    continueOnFailure: false,
    pauseBeforeMs: 400,
    timeoutMs: 5000,
    awaitResponse: '/api/pay',
    skipIfDisabled: true,
    target: { frame: 'iframe#checkout' },
  },
  { type: 'fill', selector: '#email', value: '{{email}}' },
  { type: 'type', selector: '#search', value: 'shoes', delayMs: 50 },
  { type: 'select', selector: '#country', value: 'IE' },
  { type: 'check', selector: '#terms' },
  { type: 'uncheck', selector: '#news' },
  { type: 'waitForSelector', selector: '.done', state: 'visible', optional: true },
  { type: 'waitForTimeout', ms: 500 },
  { type: 'waitForNavigation', waitUntil: 'domcontentloaded', timeoutMs: 10_000 },
  { type: 'waitForResponse', urlContains: '/api/orders', timeoutMs: 10_000 },
  { type: 'waitForPopup', urlContains: 'pay.example' },
  { type: 'switchToPopup', urlContains: 'pay.example' },
  { type: 'closePopup' },
  { type: 'screenshot', name: 'receipt', fullPage: true },
  { type: 'evaluate', expression: 'document.title' },
];

describe('browser contracts', () => {
  it('browser steps round-trip every action type', () => {
    const step = {
      id: 's1',
      name: 'Buy as a guest',
      type: 'browser',
      browser: {
        settings: { pacing: 'natural', timeoutMs: 20_000 },
        actions: EVERY_ACTION,
        extracts: [
          { variable: 'orderId', source: 'response', urlContains: '/orders', jsonPath: '$.id' },
          { variable: 'sid', source: 'cookie', cookieName: 'sid' },
          { variable: 'cart', source: 'localStorage', key: 'cart' },
          { variable: 'tab', source: 'sessionStorage', key: 'tab' },
          { variable: 'path', source: 'url', regex: '/orders/(\\w+)' },
          { variable: 'no', source: 'dom', selector: '#order-no', from: 'text' },
        ],
      },
    };
    const parsed = WorkflowStep.parse(step);
    expect(parsed.type).toBe('browser');
    if (parsed.type !== 'browser') return;
    expect(parsed.browser.actions.map((a) => a.type)).toEqual(EVERY_ACTION.map((a) => a.type));
    expect(parsed.browser.actions[1]).toEqual(EVERY_ACTION[1]);
    expect(parsed.browser.extracts).toHaveLength(6);
    expect(parsed.browser.settings).toMatchObject({
      pacing: 'natural',
      timeoutMs: 20_000,
      waitUntil: 'load',
      recordNetwork: true,
      serviceWorkers: 'block',
      highlightActions: true,
      captureActionScreenshots: false,
      captureScreenshotOnSuccess: false,
      continueOnActionFailure: false,
    });
    expect(WorkflowStep.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it('fallbacks are capped at 5 and selectors must not be empty', () => {
    const click = (over: Record<string, unknown>) =>
      BrowserAction.safeParse({ type: 'click', selector: '#go', ...over }).success;
    expect(click({ fallbackSelectors: ['a', 'b', 'c', 'd', 'e'] })).toBe(true);
    expect(click({ fallbackSelectors: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe(false);
    expect(click({ selector: '' })).toBe(false);
    expect(click({ selector: '   ' })).toBe(false);
    expect(click({ fallbackSelectors: [''] })).toBe(false);
    expect(click({ selector: 'x'.repeat(2001) })).toBe(false);
    expect(
      BrowserOperation.safeParse({
        actions: Array.from({ length: 501 }, () => ({ type: 'closePopup' })),
      }).success,
    ).toBe(false);
  });

  it('a recorded password reads as dots', () => {
    expect(maskTyped('hunter2', true)).toBe(PASSWORD_MASK);
    expect(PASSWORD_MASK).toBe('••••••');
    expect(maskTyped('guest@example.test', false)).toBe('guest@example.test');
    const event = RecordedEvent.parse({
      seq: 3,
      type: 'fill',
      selector: 'role=textbox[name="Password"]',
      value: PASSWORD_MASK,
      url: 'https://shop.example/checkout',
      at: 1_700_000_000_000,
      removed: false,
      screenshot: false,
    });
    expect(event.value).toBe('••••••');
  });

  it('a run step from M2 reads with browser null', () => {
    const m2 = {
      index: 0,
      stepId: 's1',
      name: 'GET /pets',
      type: 'api',
      status: 'passed',
      disabled: false,
      durationMs: 12,
      request: null,
      response: null,
      assertions: [],
      extracted: {},
      warnings: [],
      error: null,
      curl: null,
      poll: null,
      children: [],
    };
    expect(RunStep.parse(m2).browser).toBeNull();
  });

  it('an api draft over 200 calls is refused', () => {
    const call = (i: number) => ({
      id: `c${i}`,
      group: { key: 'a1', label: 'Click Pay now' },
      include: true,
      name: `Get order ${i}`,
      method: 'GET',
      host: 'https://api.example',
      path: `/orders/${i}`,
      queryParams: {},
      headers: {},
      extracts: [],
      assertions: [],
      secretRefs: [],
      dependsOn: [],
    });
    const draft = (n: number) => ({
      source: 'recording',
      hosts: [{ origin: 'https://api.example', calls: n, selected: true }],
      calls: Array.from({ length: n }, (_, i) => call(i + 1)),
      variables: [],
      warnings: [],
    });
    expect(ApiDraft.safeParse(draft(200)).success).toBe(true);
    expect(ApiDraft.safeParse(draft(201)).success).toBe(false);
    const big = draft(1);
    (big.calls[0] as Record<string, unknown>).body = { blob: 'x'.repeat(64 * 1024) };
    expect(ApiDraft.safeParse(big).success).toBe(false);
  });
});
