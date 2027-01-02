import { describe, expect, it } from 'vitest';
import { cronProblem, nextRunAfter, nextRunsAfter } from '../../src/util/cron.ts';

describe('cron', () => {
  it.each(['*/5 * * * *', '0 9 * * 1-5', '@daily', '@hourly', '0 0 L * *', '15 14 1 * *'])(
    'accepts %s',
    (expr) => {
      expect(cronProblem(expr, 'Europe/London')).toBeUndefined();
    },
  );

  it.each([
    ['', 'UTC', /required/],
    ['* * * * * *', 'UTC', /5 fields/],
    ['99 * * * *', 'UTC', /not a valid/i],
    ['@reboot', 'UTC', /shortcut/],
    ['0 0 31 2 *', 'UTC', /never runs/],
    ['0 9 * * *', 'Mars/Phobos', /time zone/],
    [`0 9 * * ${'1,'.repeat(100)}1`, 'UTC', /too long/],
  ])('rejects %j in %s', (expr, zone, reason) => {
    expect(cronProblem(expr, zone)).toMatch(reason);
  });

  it('rejects values that are not strings', () => {
    expect(cronProblem(42, 'UTC')).toMatch(/required/);
    expect(cronProblem('0 9 * * *', 42)).toMatch(/time zone/);
  });

  it('treats ? as *: 0 9 ? * MON fires only on Mondays', () => {
    const runs = nextRunsAfter('0 9 ? * MON', 'UTC', new Date('2026-12-31T00:00:00Z'), 4);
    expect(runs).toHaveLength(4);
    for (const r of runs) expect(r.getUTCDay()).toBe(1);
  });

  it('finds the next run in the given time zone', () => {
    expect(
      nextRunAfter('0 9 * * *', 'Asia/Kolkata', new Date('2026-12-31T00:00:00Z'))?.toISOString(),
    ).toBe('2026-12-31T03:30:00.000Z');
  });

  it('runs once on the day 02:30 does not exist (London, 29 March 2026)', () => {
    const runs = nextRunsAfter('30 2 * * *', 'Europe/London', new Date('2026-03-28T12:00:00Z'), 2);
    expect(runs.map((r) => r.toISOString().slice(0, 10))).toEqual(['2026-03-29', '2026-03-30']);
  });

  it('runs once, not twice, on the day 01:30 happens twice (London, 25 October 2026)', () => {
    const runs = nextRunsAfter('30 1 * * *', 'Europe/London', new Date('2026-10-24T12:00:00Z'), 3);
    const instants = runs.map((r) => r.getTime());
    expect(new Set(instants).size).toBe(instants.length);
    expect(runs.map((r) => r.toISOString().slice(0, 10))).toEqual([
      '2026-10-25',
      '2026-10-26',
      '2026-10-27',
    ]);
  });
});

describe('cronProblem with croner (the table Cron Studio shares)', () => {
  it.each([
    ['*/5 * * * *', undefined],
    ['0 9 ? * MON', undefined],
    ['@daily', undefined],
    [
      '@every',
      '"@every" is not a known shortcut. Use @hourly, @daily, @weekly, @monthly or @yearly.',
    ],
    ['0 0 31 2 *', 'This never runs (for example, 31 February).'],
    [
      '1 2 3',
      'Use 5 fields: minute, hour, day of month, month, day of week (for example "30 2 * * 1-5").',
    ],
    ['', 'A cron expression is required.'],
    ['61 * * * *', 'Not a valid cron expression: Invalid value for minute: 61'],
  ])('%j', (expr, message) => {
    expect(cronProblem(expr, 'Europe/London')).toBe(message);
  });
});
