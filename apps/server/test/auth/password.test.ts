import { describe, expect, it } from 'vitest';
import {
  Gate,
  GateBusyError,
  hashPassword,
  parseHash,
  passwordProblem,
  verifyPassword,
} from '../../src/auth/password.ts';

describe('password hashing', () => {
  it('verifies the password it hashed and nothing else', async () => {
    const stored = await hashPassword('a long enough passphrase');
    expect(stored).toMatch(/^scrypt\.131072\.8\.1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(await verifyPassword('a long enough passphrase', stored)).toBe(true);
    expect(await verifyPassword('a long enough passphrasE', stored)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password here')).not.toBe(
      await hashPassword('same password here'),
    );
  });

  it('never matches an unreadable stored value', async () => {
    expect(await verifyPassword('anything at all', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything at all', '')).toBe(false);
  });

  it('rejects stored parameters outside safe bounds', () => {
    const salt = Buffer.alloc(16, 1).toString('base64url');
    const hash = Buffer.alloc(32, 2).toString('base64url');
    expect(parseHash(`scrypt.131072.8.1.${salt}.${hash}`)).toBeDefined();
    expect(parseHash(`scrypt.100000.8.1.${salt}.${hash}`)).toBeUndefined(); // not a power of two
    expect(parseHash(`scrypt.${2 ** 21}.8.1.${salt}.${hash}`)).toBeUndefined(); // too much memory
    expect(parseHash(`scrypt.131072.17.1.${salt}.${hash}`)).toBeUndefined();
    expect(parseHash(`scrypt.131072.8.5.${salt}.${hash}`)).toBeUndefined();
    expect(parseHash(`scrypt.131072.8.1.AAAA.${hash}`)).toBeUndefined(); // salt too short
  });

  it('refuses to verify an oversized password', async () => {
    const stored = await hashPassword('a long enough passphrase');
    expect(await verifyPassword('x'.repeat(1025), stored)).toBe(false);
  });
});

describe('passwordProblem', () => {
  it('accepts a long, unpredictable passphrase', () => {
    expect(passwordProblem('correct horse battery', 'olive')).toBeUndefined();
  });

  it.each([
    ['short', 'Use at least 12 characters.'],
    ['x'.repeat(1025), 'Use at most 1024 characters.'],
    ['olive-is-the-best', "Don't include your username in your password."],
    ['zzzzzzzzzzzzzz', "Don't repeat a single character."],
    ['Password1234', 'That password is too common. Pick something less predictable.'],
    ['abcdefghijklmn', 'That password is too common. Pick something less predictable.'],
    ['987654321098', 'That password is too common. Pick something less predictable.'],
  ])('refuses %s', (password, message) => {
    expect(passwordProblem(password, 'olive')).toBe(message);
  });

  it('ignores usernames shorter than 3 characters', () => {
    expect(passwordProblem('xy-likes-long-walks', 'xy')).toBeUndefined();
  });
});

describe('Gate', () => {
  it('runs at most max at once and refuses past the queue', async () => {
    const gate = new Gate(1, 1);
    let release!: () => void;
    const first = gate.run(() => new Promise<string>((r) => (release = () => r('first'))));
    const second = gate.run(async () => 'second');
    await expect(gate.run(async () => 'third')).rejects.toBeInstanceOf(GateBusyError);
    release();
    expect(await first).toBe('first');
    expect(await second).toBe('second');
  });
});
