import { describe, expect, it } from 'vitest';
import { RateWindow } from '../../src/util/rate-window.ts';

describe('RateWindow', () => {
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  };

  it('allows max hits in the window', () => {
    const c = clock();
    const w = new RateWindow({ max: 3, windowMs: 60_000, now: c.now });
    expect([w.hit('a'), w.hit('a'), w.hit('a')]).toEqual([null, null, null]);
  });

  it('the next hit returns the seconds to wait', () => {
    const c = clock();
    const w = new RateWindow({ max: 2, windowMs: 60_000, now: c.now });
    w.hit('a');
    c.advance(10_000);
    w.hit('a');
    c.advance(5_000);
    expect(w.hit('a')).toBe(45);
  });

  it('hits older than the window no longer count', () => {
    const c = clock();
    const w = new RateWindow({ max: 1, windowMs: 60_000, now: c.now });
    w.hit('a');
    c.advance(60_000);
    expect(w.hit('a')).toBeNull();
  });

  it('keys are independent', () => {
    const c = clock();
    const w = new RateWindow({ max: 1, windowMs: 60_000, now: c.now });
    w.hit('a');
    expect(w.hit('b')).toBeNull();
    expect(w.hit('a')).not.toBeNull();
  });

  it('waits at least one second', () => {
    const c = clock();
    const w = new RateWindow({ max: 1, windowMs: 1_000, now: c.now });
    w.hit('a');
    c.advance(999);
    expect(w.hit('a')).toBe(1);
  });
});
