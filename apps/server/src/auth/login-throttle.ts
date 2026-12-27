// Failed sign-in tracking, keyed by username and client address together: 5 failures within 15
// minutes lock that pair for 15 minutes. Keying on the pair means someone hammering an account from
// one address cannot also lock the real owner out from theirs. The per-address request limit on the
// route covers trying many usernames.
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const MAX_ENTRIES = 10_000;

type Entry = { failures: number; first: number; lockedUntil: number };

// In memory and per server process: a restart forgets failures, which only shortens a lock.
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  key(username: string, ip: string): string {
    return `${username.trim().toLowerCase().slice(0, 64)}|${ip}`;
  }

  // Milliseconds left on a lock, 0 when not locked.
  lockRemainingMs(key: string): number {
    return Math.max(0, (this.entries.get(key)?.lockedUntil ?? 0) - this.now());
  }

  recordFailure(key: string): void {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry || now - entry.first > WINDOW_MS)
      entry = { failures: 0, first: now, lockedUntil: 0 };
    entry.failures++;
    if (entry.failures >= MAX_FAILURES) entry.lockedUntil = now + LOCK_MS;
    this.entries.set(key, entry);
    if (this.entries.size > MAX_ENTRIES) this.prune(now);
  }

  clearFailures(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [k, e] of this.entries) {
      if (e.lockedUntil <= now && now - e.first > WINDOW_MS) this.entries.delete(k);
    }
    for (const k of this.entries.keys()) {
      if (this.entries.size <= MAX_ENTRIES) break;
      this.entries.delete(k);
    }
  }
}
