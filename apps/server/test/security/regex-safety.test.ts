import { describe, expect, it } from 'vitest';
import { userRegex } from '../../src/security/regex-safety.ts';

describe('userRegex', () => {
  it('compiles ordinary patterns with flags', () => {
    expect(userRegex('^ord_\\d+$', 'i').test('ORD_42')).toBe(true);
  });

  it('caps pattern length at 500 characters', () => {
    expect(() => userRegex('a'.repeat(501))).toThrow(
      'Regular expression is too long (500 characters maximum)',
    );
    expect(() => userRegex('a'.repeat(500))).not.toThrow();
  });

  it('catastrophic backtracking finishes quickly', () => {
    const started = performance.now();
    expect(userRegex('(a+)+$').test(`${'a'.repeat(40)}!`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
