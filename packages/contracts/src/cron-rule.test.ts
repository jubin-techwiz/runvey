import { describe, expect, it } from 'vitest';
import { type CronParser, cronRuleProblem } from './cron-rule.ts';

// A stand-in parser: the real one (croner) is pinned by the server's cron tests.
const seen: string[] = [];
const parse: CronParser = (expr) => {
  seen.push(expr);
  if (expr.startsWith('61 ')) throw new Error('CronPattern: Invalid value for minute: 61');
  return { nextRun: () => (expr === '0 0 31 2 *' ? null : new Date(0)) };
};
const zone = (z: string) => z === 'Europe/London' || z === 'UTC';
const problem = (e: unknown, tz: unknown = 'Europe/London') => cronRuleProblem(e, tz, parse, zone);

describe('cronRuleProblem', () => {
  it('keeps the schedule messages', () => {
    expect(problem('*/5 * * * *')).toBeUndefined();
    expect(problem('@daily')).toBeUndefined();
    expect(problem('@every')).toBe(
      '"@every" is not a known shortcut. Use @hourly, @daily, @weekly, @monthly or @yearly.',
    );
    expect(problem('0 0 31 2 *')).toBe('This never runs (for example, 31 February).');
    expect(problem('0 0 * * * *')).toBe(
      'Use 5 fields: minute, hour, day of month, month, day of week. Seconds and years are not supported, so the shortest interval is one minute.',
    );
    expect(problem('1 2 3')).toBe(
      'Use 5 fields: minute, hour, day of month, month, day of week (for example "30 2 * * 1-5").',
    );
    expect(problem('')).toBe('A cron expression is required.');
    expect(problem('61 * * * *')).toBe('Not a valid cron expression: Invalid value for minute: 61');
    expect(problem('* * * * *', 'Mars/Base')).toBe(
      '"Mars/Base" is not a known time zone. Use a name such as Europe/London or UTC.',
    );
  });

  it('reads ? as * before parsing', () => {
    expect(problem('0 9 ? * MON')).toBeUndefined();
    expect(seen).toContain('0 9 * * MON');
  });
});
