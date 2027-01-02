// Hits per key in a sliding window, in memory, pruned as it is read. One process only: enough for
// the per-user and per-address limits a single Runvey server keeps.
export class RateWindow {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly seen = new Map<string, number[]>();

  constructor(opts: { max: number; windowMs: number; now?: () => number }) {
    this.max = opts.max;
    this.windowMs = opts.windowMs;
    this.now = opts.now ?? Date.now;
  }

  // Records one hit: null when under the limit, else the whole seconds (at least 1) to wait.
  hit(key: string): number | null {
    const now = this.now();
    const recent = (this.seen.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.seen.set(key, recent);
      const oldest = recent[0] ?? now;
      return Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
    }
    recent.push(now);
    this.seen.set(key, recent);
    if (this.seen.size > 10_000) this.prune(now);
    return null;
  }

  private prune(now: number) {
    for (const [key, times] of this.seen) {
      if (times.every((t) => now - t >= this.windowMs)) this.seen.delete(key);
    }
  }
}
