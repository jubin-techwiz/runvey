import { describe, expect, it } from 'vitest';
import { RunEvent } from './runs.ts';
import { Assertion, WorkflowStep } from './tests.ts';

describe('test schemas', () => {
  it('an assertion needs expected unless it checks existence', () => {
    expect(Assertion.safeParse({ type: 'jsonpath', jsonPath: '$.id', op: 'exists' }).success).toBe(
      true,
    );
    expect(Assertion.safeParse({ type: 'jsonpath', jsonPath: '$.id', op: 'equals' }).success).toBe(
      false,
    );
    expect(
      Assertion.safeParse({ type: 'jsonpath', jsonPath: '$.id', op: 'equals', expected: '7' })
        .success,
    ).toBe(true);
    // op defaults to exists
    const parsed = Assertion.parse({ type: 'jsonpath', jsonPath: '$.id' });
    expect(parsed.type === 'jsonpath' && parsed.op).toBe('exists');
  });

  it('status expected is an HTTP status', () => {
    expect(Assertion.safeParse({ type: 'status', expected: 200 }).success).toBe(true);
    expect(Assertion.safeParse({ type: 'status', expected: 99 }).success).toBe(false);
    expect(Assertion.safeParse({ type: 'status', expected: 600 }).success).toBe(false);
    expect(Assertion.safeParse({ type: 'status', expected: 200.5 }).success).toBe(false);
    const parsed = Assertion.parse({ type: 'status', expected: 201 });
    expect(parsed.type === 'status' && parsed.op).toBe('equals');
  });

  it('a browser step gets the common step defaults', () => {
    const step = { id: 's1', name: 'Open the shop', type: 'browser', browser: { actions: [] } };
    const parsed = WorkflowStep.parse(step);
    expect(parsed.type).toBe('browser');
    expect(parsed.type === 'browser' && parsed.browser.actions).toEqual([]);
    expect(parsed.enabled).toBe(true);
    expect(parsed.continueOnFailure).toBe(false);
  });
});

describe('run schemas', () => {
  it('run events are discriminated by type', () => {
    expect(
      RunEvent.safeParse({
        type: 'step-progress',
        path: [3],
        attempt: 2,
        elapsedMs: 5000,
        lastStatus: 202,
        nextInMs: 5000,
      }).success,
    ).toBe(true);
    expect(
      RunEvent.safeParse({ type: 'step-skip', path: [4], name: 'Pay', disabled: false }).success,
    ).toBe(true);
    // a progress event without its fields is not a skip
    expect(RunEvent.safeParse({ type: 'step-progress', path: [3], name: 'Pay' }).success).toBe(
      false,
    );
    expect(RunEvent.safeParse({ type: 'nonsense' }).success).toBe(false);
  });
});
