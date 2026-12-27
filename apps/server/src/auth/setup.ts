import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

// Crockford base32 without I, L, O and U: easy to read from a log and type by hand.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUPS = 4;
const GROUP_LENGTH = 4;

const normalize = (code: string) => code.toUpperCase().replace(/[\s-]/g, '');
const digest = (code: string) => createHash('sha256').update(normalize(code)).digest();

// The one-time code that proves the person creating the owner account can read the server's log.
// A new one is made each time the server starts with no accounts; it is shown only in the log.
// 16 characters of base32 is 80 bits, too many to guess even without the route's rate limit.
export class SetupCode {
  private used = false;

  readonly value: string;

  private constructor(value: string) {
    this.value = value;
  }

  static generate(): SetupCode {
    const groups = Array.from({ length: GROUPS }, () =>
      Array.from({ length: GROUP_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''),
    );
    return new SetupCode(groups.join('-'));
  }

  // Constant-time, ignoring case, spaces and dashes.
  matches(given: string): boolean {
    return !this.used && timingSafeEqual(digest(given), digest(this.value));
  }

  consume(): void {
    this.used = true;
  }
}
