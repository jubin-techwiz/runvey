import type { RunEvent } from '@runvey/contracts';

// Live run events for the SSE route. Each run's events are numbered 1, 2, 3… and buffered, so a
// client that connects late or reconnects (Last-Event-ID) gets what it missed and nothing twice.
// Events arrive already masked (RunService publishes masked steps only).

export type Send = (id: number, event: RunEvent) => void;

export type RunEventHubOptions = {
  // How long a finished run's buffer is kept for late or reconnecting clients.
  keepMs?: number;
  maxRuns?: number;
  maxAgeMs?: number;
  now?: () => number;
};

type Buffer = {
  workspaceId: string | null;
  events: { id: number; event: RunEvent }[];
  next: number;
  listeners: Set<Send>;
  done: boolean;
  createdAt: number;
};

const samePath = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

export class RunEventHub {
  private readonly runs = new Map<string, Buffer>();
  private readonly keepMs: number;
  private readonly maxRuns: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;

  constructor(options: RunEventHubOptions = {}) {
    this.keepMs = options.keepMs ?? 30_000;
    this.maxRuns = options.maxRuns ?? 500;
    this.maxAgeMs = options.maxAgeMs ?? 2 * 60 * 60_000;
    this.now = options.now ?? Date.now;
  }

  has(runId: string): boolean {
    return this.runs.has(runId);
  }

  // How many streams are following this run.
  listenerCount(runId: string): number {
    return this.runs.get(runId)?.listeners.size ?? 0;
  }

  publish(runId: string, workspaceId: string, event: RunEvent): number {
    const buffer = this.bufferFor(runId);
    buffer.workspaceId ??= workspaceId;
    const id = buffer.next++;
    // Only the latest progress of a step is worth replaying, and none once the step completed.
    if (event.type === 'step-progress' || event.type === 'step-complete') {
      buffer.events = buffer.events.filter(
        (e) => e.event.type !== 'step-progress' || !samePath(e.event.path, event.path),
      );
    }
    buffer.events.push({ id, event });
    for (const send of buffer.listeners) send(id, event);
    if (event.type === 'run-complete') this.complete(runId);
    return id;
  }

  // Replays the buffered events after `afterId`, then sends new ones as they come. Returns the
  // unsubscribe function.
  subscribe(runId: string, afterId: number, send: Send): () => void {
    const buffer = this.bufferFor(runId);
    for (const { id, event } of buffer.events) if (id > afterId) send(id, event);
    buffer.listeners.add(send);
    return () => {
      buffer.listeners.delete(send);
    };
  }

  // No more events for this run: its buffer goes after keepMs.
  complete(runId: string): void {
    const buffer = this.runs.get(runId);
    if (!buffer || buffer.done) return;
    buffer.done = true;
    const drop = () => {
      if (this.runs.get(runId) === buffer) this.runs.delete(runId);
    };
    if (this.keepMs <= 0) drop();
    else setTimeout(drop, this.keepMs).unref();
  }

  private bufferFor(runId: string): Buffer {
    const found = this.runs.get(runId);
    if (found) return found;
    this.sweep();
    const created: Buffer = {
      workspaceId: null,
      events: [],
      next: 1,
      listeners: new Set(),
      done: false,
      createdAt: this.now(),
    };
    this.runs.set(runId, created);
    return created;
  }

  // Buffers older than maxAgeMs go, and the oldest go (finished ones first) past maxRuns.
  private sweep(): void {
    const oldest = this.now() - this.maxAgeMs;
    for (const [id, b] of this.runs) {
      if (b.createdAt >= oldest) break;
      this.runs.delete(id);
    }
    while (this.runs.size >= this.maxRuns) {
      const victim = [...this.runs].find(([, b]) => b.done)?.[0] ?? this.runs.keys().next().value;
      if (victim === undefined) return;
      this.runs.delete(victim);
    }
  }
}
