import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { MAX_PASSWORD_LENGTH } from '@runvey/contracts';

// The rules for choosing a password are shared with the web app (contracts/password-rules.ts).
export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblem } from '@runvey/contracts';

// Password hashing with scrypt: memory-hard and in Node's standard library (no native dependency).
// The parameters follow the OWASP Password Storage Cheat Sheet (N=2^17, r=8, p=1). They are stored
// with each hash, so they can be raised later without invalidating existing passwords.
//
// Stored form: scrypt.<N>.<r>.<p>.<salt>.<hash>, salt and hash in base64url.

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const COST = { N: 2 ** 17, r: 8, p: 1 } as const;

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
