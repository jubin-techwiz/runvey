import { describe, expect, it } from 'vitest';
import {
  type BuilderField,
  builderText,
  explain,
  FIELDS,
  fromHash,
  nextRuns,
  parseBuilder,
  scheduleProblem,
  toHash,
  validate,
} from './cron-lib.ts';

describe('validate', () => {
  it.each([
    ['30 2 * * 1-5', 'unix'],
    ['*/15 * * * *', 'unix'],
    ['0 9 ? * MON-FRI', 'unix'],
    ['@daily', 'unix'],
    ['0 0 L * *', 'unix'],
    ['0 0 9 * * MON-FRI', 'spring'],
    ['0 0 9 ? * MON-FRI', 'spring'],
  ] as const)('accepts %s (%s)', (expr, dialect) => {
    expect(validate(expr, dialect)).toEqual({ ok: true });
  });

  it.each([
    ['0 25 * * *', 'unix', 'Hour', 'Hour: 25 is out of range 0–23.'],
    ['61 * * * *', 'unix', 'Minute', 'Minute: 61 is out of range 0–59.'],
    ['0 9 32 * *', 'unix', 'Day of month', 'Day of month: 32 is out of range 1–31.'],
    ['0 9 * 13 *', 'unix', 'Month', 'Month: 13 is out of range 1–12.'],
    ['0 9 * * 8', 'unix', 'Day of week', 'Day of week: 8 is out of range 0–7.'],
    ['0 9 * * 1-9', 'unix', 'Day of week', 'Day of week: 9 is out of range 0–7.'],
    ['*/0 * * * *', 'unix', 'Minute', 'Minute: a step of 0 never moves on. Use 1 or more.'],
    ['60 0 9 * * *', 'spring', 'Second', 'Second: 60 is out of range 0–59.'],
  ] as const)('names the field: %s', (expr, dialect, field, message) => {
    expect(validate(expr, dialect)).toEqual({ ok: false, field, message });
  });

  it('counts fields per dialect', () => {
    expect(validate('0 0 9 * * *', 'unix')).toEqual({
      ok: false,
      field: 'Expression',
      message: 'Unix cron has 5 fields, and this has 6. If the first is seconds, choose Spring.',
    });
    expect(validate('0 9 * * *', 'spring')).toEqual({
      ok: false,
      field: 'Expression',
      message:
        'Spring cron has 6 fields, starting with seconds, and this has 5. Add seconds, or choose Unix.',
    });
  });

  it('7 fields refused', () => {
    const r = validate('0 0 9 ? * 2-6 2027', 'spring');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.field).toBe('Expression');
      expect(r.message).toMatch(/7 fields/);
      expect(r.message).toMatch(/day names such as MON-FRI/);
    }
  });

  it('an empty expression', () => {
    expect(validate('  ', 'unix')).toEqual({
      ok: false,
      field: 'Expression',
      message: 'Enter a cron expression.',
    });
  });

  it('a date that never comes', () => {
    expect(validate('0 0 31 2 *', 'unix')).toEqual({
      ok: false,
      field: 'Expression',
      message: 'This never runs (for example, 31 February).',
    });
  });
});

describe('explain', () => {
  it.each([
    ['30 2 * * 1-5', 'unix', 'At 02:30, Monday through Friday'],
    ['*/15 * * * *', 'unix', 'Every 15 minutes'],
    ['0 0 9 * * MON-FRI', 'spring', 'At 09:00, Monday through Friday'],
    ['0 0 L * *', 'unix', 'At 00:00, on the last day of the month'],
    ['@daily', 'unix', 'At 00:00'],
    ['0 9 * * 5#2', 'unix', 'At 09:00, on the second Friday of the month'],
  ] as const)('%s', (expr, dialect, words) => {
    expect(explain(expr, dialect)).toBe(words);
  });

  it('day-of-month and day-of-week both set adds the either-or note', () => {
    expect(explain('0 9 13 * 5', 'unix')).toBe(
      'At 09:00, on day 13 of the month, and on Friday. It runs when either the day of the month or the day of the week matches, not only when both do.',
    );
  });

  it('is empty for an invalid expression', () => {
    expect(explain('0 25 * * *', 'unix')).toBe('');
  });
});

describe('nextRuns', () => {
  it('Europe/London: 02:30 weekdays across the March 2027 change', () => {
    const runs = nextRuns(
      '30 2 * * 1-5',
      'unix',
      'Europe/London',
      new Date('2027-03-25T12:00:00Z'),
      3,
    );
    expect(runs.map((r) => r.at.toISOString())).toEqual([
      '2027-03-26T02:30:00.000Z',
      '2027-03-29T01:30:00.000Z',
      '2027-03-30T01:30:00.000Z',
    ]);
    expect(runs[0]).toMatchObject({
      local: 'Fri 26 Mar 2027, 02:30 GMT',
      utc: '2027-03-26 02:30 UTC',
      offset: '+00:00',
      dst: null,
    });
    expect(runs[1]).toMatchObject({ local: 'Mon 29 Mar 2027, 02:30 BST', offset: '+01:00' });
  });

  it('Europe/London: a time in the skipped hour is a gap', () => {
    const runs = nextRuns(
      '30 1 * * *',
      'unix',
      'Europe/London',
      new Date('2027-03-27T12:00:00Z'),
      2,
    );
    expect(runs.map((r) => [r.at.toISOString(), r.dst])).toEqual([
      ['2027-03-28T01:00:00.000Z', 'gap'],
      ['2027-03-29T00:30:00.000Z', null],
    ]);
  });

  it('Europe/London: a time that happens twice is an overlap', () => {
    const runs = nextRuns(
      '30 1 * * *',
      'unix',
      'Europe/London',
      new Date('2027-10-30T12:00:00Z'),
      2,
    );
    expect(runs.map((r) => [r.at.toISOString(), r.dst])).toEqual([
      ['2027-10-31T00:30:00.000Z', 'overlap'],
      ['2027-11-01T01:30:00.000Z', null],
    ]);
  });

  it('America/New_York: the March gap and the November overlap', () => {
    const gap = nextRuns(
      '30 2 * * *',
      'unix',
      'America/New_York',
      new Date('2027-03-13T12:00:00Z'),
      2,
    );
    expect(gap.map((r) => [r.at.toISOString(), r.dst])).toEqual([
      ['2027-03-14T07:00:00.000Z', 'gap'],
      ['2027-03-15T06:30:00.000Z', null],
    ]);
    expect(gap[1]).toMatchObject({ local: 'Mon 15 Mar 2027, 02:30 EDT', offset: '-04:00' });
    const overlap = nextRuns(
      '30 1 * * *',
      'unix',
      'America/New_York',
      new Date('2027-11-06T12:00:00Z'),
      2,
    );
    expect(overlap.map((r) => [r.at.toISOString(), r.dst])).toEqual([
      ['2027-11-07T05:30:00.000Z', 'overlap'],
      ['2027-11-08T06:30:00.000Z', null],
    ]);
  });

  it('Spring runs show seconds', () => {
    const [run] = nextRuns(
      '15 0 9 * * MON-FRI',
      'spring',
      'UTC',
      new Date('2027-01-01T00:00:00Z'),
      1,
    );
    expect(run).toMatchObject({
      local: 'Fri 1 Jan 2027, 09:00:15 UTC',
      utc: '2027-01-01 09:00:15 UTC',
    });
  });

  it('is empty for an invalid expression or zone', () => {
    expect(nextRuns('0 25 * * *', 'unix', 'UTC', new Date(), 3)).toEqual([]);
    expect(nextRuns('0 9 * * *', 'unix', 'Mars/Base', new Date(), 3)).toEqual([]);
  });
});

describe('the builder', () => {
  const choices: [string, BuilderField][] = [
    ['every', { mode: 'every' }],
    ['every N', { mode: 'step', step: 15 }],
    ['specific', { mode: 'specific', values: [0, 30] }],
    ['one value', { mode: 'specific', values: [5] }],
    ['range', { mode: 'range', from: 1, to: 5 }],
  ];
  it.each(choices)('round-trips %s', (_, field) => {
    const minute = FIELDS.unix[0];
    if (!minute) throw new Error('no minute field');
    expect(parseBuilder(builderText(field), minute)).toEqual(field);
  });

  it('an expression it cannot show is Custom', () => {
    const dow = FIELDS.unix[4];
    if (!dow) throw new Error('no day-of-week field');
    expect(parseBuilder('MON-FRI', dow)).toEqual({ mode: 'custom', text: 'MON-FRI' });
    expect(parseBuilder('1-5/2', dow)).toEqual({ mode: 'custom', text: '1-5/2' });
    expect(parseBuilder('9', dow)).toEqual({ mode: 'custom', text: '9' });
  });
});

describe('the badge', () => {
  // The server's table (apps/server/test/util/cron.test.ts): the same answers, word for word.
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
  ])('the badge agrees with the server rule: %j', (expr, message) => {
    expect(scheduleProblem(expr, 'Europe/London')).toBe(message);
  });

  it('a Spring 6-field expression never passes the badge', () => {
    expect(validate('0 0 9 * * MON-FRI', 'spring')).toEqual({ ok: true });
    expect(scheduleProblem('0 0 9 * * MON-FRI', 'Europe/London')).toMatch(/Use 5 fields/);
  });

  it('an unknown zone fails the badge', () => {
    expect(scheduleProblem('0 9 * * *', 'Mars/Base')).toMatch(/not a known time zone/);
  });
});

describe('the hash', () => {
  it('round-trips', () => {
    const state = { expr: '30 2 * * 1-5', zone: 'Europe/London', dialect: 'unix' } as const;
    expect(toHash(state)).toBe('e=30+2+*+*+1-5&tz=Europe%2FLondon&d=unix');
    expect(fromHash(`#${toHash(state)}`)).toEqual(state);
  });

  it('ignores what it does not know', () => {
    expect(fromHash('#d=quartz&e=1')).toEqual({ expr: '1' });
    expect(fromHash('')).toEqual({});
  });
});
