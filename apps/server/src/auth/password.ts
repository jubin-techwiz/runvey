import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

// Password hashing with scrypt: memory-hard and in Node's standard library (no native dependency).
// The parameters follow the OWASP Password Storage Cheat Sheet (N=2^17, r=8, p=1). They are stored
// with each hash, so they can be raised later without invalidating existing passwords.
//
// Stored form: scrypt.<N>.<r>.<p>.<salt>.<hash>, salt and hash in base64url.

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const COST = { N: 2 ** 17, r: 8, p: 1 } as const;
export const MIN_PASSWORD_LENGTH = 12;
// Bounds the work a single request can ask for.
export const MAX_PASSWORD_LENGTH = 1024;

type Parsed = { N: number; r: number; p: number; salt: Buffer; hash: Buffer };

function scrypt(
  password: string,
  salt: Buffer,
  cost: { N: number; r: number; p: number },
  keylen: number,
) {
  return new Promise<Buffer>((resolve, reject) => {
    // maxmem must cover 128·N·r bytes plus slack, or Node refuses the call.
    const maxmem = 128 * cost.N * cost.r * 2 + 4 * 1024 * 1024;
    scryptCallback(password.normalize('NFKC'), salt, keylen, { ...cost, maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

// A stored hash, or undefined when it is malformed or asks for unsafe amounts of memory or time.
export function parseHash(stored: string): Parsed | undefined {
  const m = /^scrypt\.(\d+)\.(\d+)\.(\d+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(stored.trim());
  if (!m) return undefined;
  const [N, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!Number.isInteger(Math.log2(N)) || N < 2 ** 14 || N > 2 ** 20) return undefined;
  if (r < 1 || r > 16 || p < 1 || p > 4) return undefined;
  const salt = Buffer.from(m[4] ?? '', 'base64url');
  const hash = Buffer.from(m[5] ?? '', 'base64url');
  if (salt.length < 16 || hash.length < 16) return undefined;
  return { N, r, p, salt, hash };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const hash = await scrypt(password, salt, COST, KEY_LENGTH);
  return `scrypt.${COST.N}.${COST.r}.${COST.p}.${salt.toString('base64url')}.${hash.toString('base64url')}`;
}

// Constant-time comparison of the derived key. A stored value that does not parse never matches.
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed || password.length > MAX_PASSWORD_LENGTH) return false;
  const derived = await scrypt(password, parsed.salt, parsed, parsed.hash.length);
  return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
}

// Passwords of 12 or more characters that still appear in breach lists. The length minimum already
// rules out most common passwords, so a short list covers the rest.
const COMMON = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789123',
  '111111111111',
  '000000000000',
  '123123123123',
  'qwertyuiopas',
  'qwertyuiop123',
  'qwerty123456',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'zaq12wsxcde3',
  'asdfghjkl123',
  'passwordpassword',
  'password1234',
  'password12345',
  'password123456',
  'password@123',
  'password!123',
  'p@ssw0rd1234',
  'iloveyou1234',
  'welcome12345',
  'welcome@1234',
  'changeme1234',
  'letmein12345',
  'administrator',
  'admin1234567',
  'adminadmin123',
  'trustno1trustno1',
  'abcdefghijkl',
  'abcd12345678',
  'abc123456789',
  'football1234',
  'baseball1234',
  'superman1234',
  'monkey123456',
  'dragon123456',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'whatever1234',
  'qwertyqwerty',
  'asdfasdfasdf',
  'aaaaaaaaaaaa',
  'runveyrunvey',
  'runvey123456',
  'runveypassword',
]);

// A run such as "abcdefghijklm" or "987654321098": counting up or down by one the whole way.
function isSequence(s: string): boolean {
  if (s.length < 6) return false;
  const codes = [...s.toLowerCase()].map((c) => c.charCodeAt(0));
  const step = (codes[1] ?? 0) - (codes[0] ?? 0);
  if (Math.abs(step) !== 1) return false;
  return codes.every((c, i) => {
    if (i === 0) return true;
    const prev = codes[i - 1] ?? 0;
    // 9 → 0 continues a counting run in either direction.
    return (
      c - prev === step ||
      (step === 1 && prev === 57 && c === 48) ||
      (step === -1 && prev === 48 && c === 57)
    );
  });
}

// Why a password is not acceptable, as a sentence to show the person, or undefined.
// Length matters far more than composition rules (NIST SP 800-63B).
export function passwordProblem(password: string, username?: string): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH)
    return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (username && username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    return "Don't include your username in your password.";
  }
  if (/^(.)\1+$/.test(password)) return "Don't repeat a single character.";
  if (COMMON.has(password.toLowerCase()) || isSequence(password)) {
    return 'That password is too common. Pick something less predictable.';
  }
  return undefined;
}

export class GateBusyError extends Error {
  constructor() {
    super('Too many password checks are waiting');
    this.name = 'GateBusyError';
  }
}

// Limits how many hashes run at once. Each holds about 128 MB while it works, so a burst of sign-in
// attempts waits in a bounded queue instead of exhausting memory.
export class Gate {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  private readonly max: number;
  private readonly maxQueue: number;

  constructor(max: number, maxQueue: number) {
    this.max = max;
    this.maxQueue = maxQueue;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      if (this.waiting.length >= this.maxQueue) throw new GateBusyError();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
