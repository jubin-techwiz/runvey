import { describe, expect, it } from 'vitest';
import { evaluateJsExpression } from '../../src/security/js-sandbox.ts';

describe('script sandbox', () => {
  it('evaluates an expression', async () => {
    expect(await evaluateJsExpression('1+1', {})).toBe(2);
  });

  it('reads values from the context, by name and through vars', async () => {
    expect(await evaluateJsExpression('order.total * 2', { order: { total: 21 } })).toBe(42);
    expect(await evaluateJsExpression('vars["user-id"]', { 'user-id': 'u1' })).toBe('u1');
  });

  it('accepts a function body', async () => {
    expect(await evaluateJsExpression('const s = a + b; return s;', { a: 1, b: 2 })).toBe(3);
  });

  it('has btoa and atob', async () => {
    expect(await evaluateJsExpression('btoa("user:pass")', {})).toBe('dXNlcjpwYXNz');
    expect(await evaluateJsExpression('atob("dXNlcjpwYXNz")', {})).toBe('user:pass');
  });

  it('cannot reach Node', async () => {
    expect(await evaluateJsExpression('typeof process', {})).toBe('undefined');
    expect(await evaluateJsExpression('typeof require', {})).toBe('undefined');
    expect(await evaluateJsExpression('typeof globalThis.fetch', {})).toBe('undefined');
    expect(await evaluateJsExpression("typeof Function('return this')().process", {})).toBe(
      'undefined',
    );
  });

  it('context values are copies, not host objects', async () => {
    const order = { total: 1 };
    await evaluateJsExpression('order.total = 99', { order });
    expect(order.total).toBe(1);
  });

  it('stops an infinite loop', async () => {
    await expect(evaluateJsExpression('while (true) {}', {})).rejects.toThrow(
      'timed out after 1000 ms',
    );
  });

  it('stops runaway memory use', async () => {
    await expect(
      evaluateJsExpression('const a = []; while (true) { a.push("x".repeat(1e5)); }', {}),
    ).rejects.toThrow(/used too much memory|timed out/);
  });

  it('reports script errors', async () => {
    await expect(evaluateJsExpression('nope.x', {})).rejects.toThrow(/ReferenceError/);
  });

  it('undefined result is undefined', async () => {
    expect(await evaluateJsExpression('undefined', {})).toBeUndefined();
  });
});
