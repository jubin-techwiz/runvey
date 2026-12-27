// Runs wait here, first in first out, and at most `max` execute at once. A run is a background
// job: the request that started it has already been answered.

export type RunJob = (signal: AbortSignal) => Promise<void>;

type Entry = { runId: string; job: RunJob; controller: AbortController };

export class RunQueue {
  private readonly waiting: Entry[] = [];
  private readonly running = new Map<string, Entry>();
  private readonly max: number;
  private readonly onError: (err: unknown, runId: string) => void;

  constructor(max: number, onError: (err: unknown, runId: string) => void = () => {}) {
    this.max = max;
    this.onError = onError;
  }

  get size(): number {
    return this.waiting.length + this.running.size;
  }

  enqueue(runId: string, job: RunJob): void {
    this.waiting.push({ runId, job, controller: new AbortController() });
    this.drain();
  }

  // 'queued': removed before it started. 'running': its signal was aborted. false: not here.
  cancel(runId: string): 'queued' | 'running' | false {
    const at = this.waiting.findIndex((e) => e.runId === runId);
    if (at !== -1) {
      this.waiting.splice(at, 1);
      return 'queued';
    }
    const entry = this.running.get(runId);
    if (!entry) return false;
    entry.controller.abort();
    return 'running';
  }

  private drain(): void {
    while (this.running.size < this.max) {
      const next = this.waiting.shift();
      if (!next) return;
      this.running.set(next.runId, next);
      next
        .job(next.controller.signal)
        .catch((err: unknown) => this.onError(err, next.runId))
        .finally(() => {
          this.running.delete(next.runId);
          this.drain();
        });
    }
  }
}
