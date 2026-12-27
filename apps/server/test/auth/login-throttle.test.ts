import { describe, expect, it } from 'vitest';
import { LoginThrottle } from '../../src/auth/login-throttle.ts';

describe('LoginThrottle', () => {
  it('locks a username and address pair after 5 failures for 15 minutes', () => {
    let now = 1_000_000;
    const throttle = new LoginThrottle(() => now);
    const key = throttle.key(' Olive ', '10.0.0.1');
    for (let i = 0; i < 4; i++) throttle.recordFailure(key);
    expect(throttle.lockRemainingMs(key)).toBe(0);
    throttle.recordFailure(key);
    expect(throttle.lockRemainingMs(key)).toBe(15 * 60_000);
    now += 15 * 60_000;
    expect(throttle.lockRemainingMs(key)).toBe(0);
  });

  it('keys on the pair, so another address is not locked out', () => {
    const throttle = new LoginThrottle();
    const attacker = throttle.key('olive', '10.0.0.1');
    for (let i = 0; i < 5; i++) throttle.recordFailure(attacker);
    expect(throttle.lockRemainingMs(throttle.key('OLIVE', '10.0.0.1'))).toBeGreaterThan(0);
    expect(throttle.lockRemainingMs(throttle.key('olive', '10.0.0.2'))).toBe(0);
  });

  it('forgets failures outside the 15-minute window and after success', () => {
    let now = 0;
    const throttle = new LoginThrottle(() => now);
    const key = throttle.key('olive', 'ip');
    for (let i = 0; i < 4; i++) throttle.recordFailure(key);
    now += 15 * 60_000 + 1;
    throttle.recordFailure(key);
    expect(throttle.lockRemainingMs(key)).toBe(0);
    for (let i = 0; i < 3; i++) throttle.recordFailure(key);
    throttle.clearFailures(key);
    throttle.recordFailure(key);
    expect(throttle.lockRemainingMs(key)).toBe(0);
  });
});
