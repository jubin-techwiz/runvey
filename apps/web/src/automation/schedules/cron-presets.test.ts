import { describe, expect, it } from 'vitest';
import { PRESETS, presetOf, whenWords } from './cron-presets.ts';

describe('cron presets', () => {
  it('lists the presets from the mockup, in order', () => {
    expect(PRESETS.map((p) => [p.label, p.cron])).toEqual([
      ['Every hour', '0 * * * *'],
      ['Every day at 09:00', '0 9 * * *'],
      ['Weekdays at 09:00', '0 9 * * 1-5'],
      ['Every Monday at 09:00', '0 9 * * 1'],
    ]);
  });

  it('finds the preset an expression is, ignoring extra spaces', () => {
    expect(presetOf('0 9 * * 1-5')).toBe('weekdays-9');
    expect(presetOf('  0  9 * *   1-5 ')).toBe('weekdays-9');
  });

  it('anything else is custom', () => {
    expect(presetOf('*/15 * * * *')).toBe('custom');
    expect(presetOf('')).toBe('custom');
  });

  it('describes a preset in words and anything else by its expression', () => {
    expect(whenWords('0 9 * * 1-5')).toBe('Weekdays at 09:00');
    expect(whenWords('*/15 * * * *')).toBe('*/15 * * * *');
  });

  it('says simple daily, weekday and weekly times in words too', () => {
    expect(whenWords('0 2 * * *')).toBe('Every day at 02:00');
    expect(whenWords('30 7 * * 1-5')).toBe('Weekdays at 07:30');
    expect(whenWords('0 18 * * 5')).toBe('Every Friday at 18:00');
    expect(whenWords('0 18 * * 0')).toBe('Every Sunday at 18:00');
    expect(whenWords('15 * * * *')).toBe('Every hour at :15');
    expect(whenWords('0 2 1 * *')).toBe('0 2 1 * *');
    expect(whenWords('0 24 * * *')).toBe('0 24 * * *');
  });
});
