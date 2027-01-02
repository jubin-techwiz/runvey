import type { RunStep, Workflow } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { runStep } from '@/test/run-fixtures.ts';
import { applyChange } from './apply-change.tsx';

const STAMP = '2027-01-02T00:00:00.000Z';
const SETTINGS = {
  waitUntil: 'load',
  captureScreenshotOnSuccess: false,
  recordNetwork: true,
  serviceWorkers: 'block',
  continueOnActionFailure: false,
  pacing: 'smart',
  highlightActions: true,
  captureActionScreenshots: false,
};
const workflow = (actions: unknown[], assertions: unknown[] = []) =>
  ({
    id: 'w1',
    name: 'Checkout',
    description: '',
    tags: [],
    version: 3,
    lastChange: null,
    environmentId: null,
    variables: [],
    steps: [
      {
        id: 'b1',
        name: 'Buy',
        type: 'browser',
        enabled: true,
        continueOnFailure: false,
        browser: { settings: SETTINGS, actions, extracts: [] },
      },
      {
        id: 'a1',
        name: 'Order',
        type: 'api',
        enabled: true,
        continueOnFailure: false,
        request: { method: 'GET', url: '/orders', pathParams: {}, query: {}, headers: {} },
        assertions,
        extracts: [],
      },
    ],
    createdAt: STAMP,
    updatedAt: STAMP,
  }) as unknown as Workflow;

// The step as the run logged it: the action the AI was asked about.
const logged = runStep({
  stepId: 'b1',
  type: 'browser',
  status: 'failed',
  browser: {
    finalUrl: 'https://shop.example/checkout',
    actions: [
      { index: 0, type: 'navigate', status: 'passed', durationMs: 1, startedAt: 1 },
      {
        index: 1,
        type: 'click',
        status: 'failed',
        durationMs: 1,
        startedAt: 2,
        selector: '#buy-now',
      },
    ],
    network: [],
    networkDropped: 0,
    console: [],
    screenshots: [],
  },
}) as unknown as RunStep;
const selector = {
  kind: 'selector' as const,
  stepId: 'b1',
  actionIndex: 1,
  selector: '[data-test="buy"]',
};

describe('applying an AI change to the newest version', () => {
  it('moves the selector when the action is still the one the AI saw', () => {
    const doc = workflow([
      { type: 'navigate', url: 'https://shop.example' },
      { type: 'click', selector: '#buy-now' },
    ]);
    const next = applyChange(selector, doc, logged) as Workflow;
    expect(next.steps[0]).toMatchObject({
      browser: {
        actions: [
          {},
          { type: 'click', selector: '[data-test="buy"]', fallbackSelectors: ['#buy-now'] },
        ],
      },
    });
  });

  it('refuses when an action was inserted before it', () => {
    const doc = workflow([
      { type: 'navigate', url: 'https://shop.example' },
      { type: 'fill', selector: '#email', value: 'a@b.c' },
      { type: 'click', selector: '#buy-now' },
    ]);
    expect(applyChange(selector, doc, logged)).toBeNull();
  });

  it('refuses when the action now finds another element', () => {
    const doc = workflow([
      { type: 'navigate', url: 'https://shop.example' },
      { type: 'click', selector: '#checkout' },
    ]);
    expect(applyChange(selector, doc, logged)).toBeNull();
  });

  it('refuses an assertion replacement past the end, or of another kind of check', () => {
    const status = { type: 'status', op: 'equals', expected: 200 } as const;
    const change = (replaceIndex: number) => ({
      kind: 'assertion' as const,
      stepId: 'a1',
      assertion: status,
      replaceIndex,
    });
    const doc = workflow(
      [],
      [{ type: 'jsonpath', jsonPath: '$.total', op: 'equals', expected: '42' }],
    );
    expect(applyChange(change(3), doc)).toBeNull();
    expect(applyChange(change(0), doc)).toBeNull();
    const same = workflow([], [{ type: 'status', op: 'equals', expected: 201 }]);
    expect((applyChange(change(0), same) as Workflow).steps[1]).toMatchObject({
      assertions: [status],
    });
  });
});
