import type { Page } from 'playwright-core';
import type { WebSocket } from 'ws';
import { HttpError } from '../errors.ts';
import type { RunService } from '../execution/run-service.ts';
import type { LiveSource } from './live-socket.ts';
import { type OpenSession, Screencast, sendMessage } from './screencast.ts';

// The live view of runs: one screencast per run, made on the run's first browser step and ended
// with the run. Run views are read-only: what viewers send is ignored. A viewer who arrives
// before the run reaches a browser step waits, connected, until it does.

const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);

export class RunLiveViews {
  private readonly openSession: OpenSession | undefined;
  private readonly views = new Map<string, Screencast>();
  private readonly waiting = new Map<string, Set<WebSocket>>();

  constructor(opts: { openSession?: OpenSession } = {}) {
    this.openSession = opts.openSession;
  }

  // The run's browser shows this page now: its first browser step, or a popup it switched to.
  setActivePage(runId: string, page: Page): void {
    let view = this.views.get(runId);
    if (!view) {
      view = new Screencast(this.openSession ? { openSession: this.openSession } : {});
      this.views.set(runId, view);
    }
    void view.setPage(page);
    const early = this.waiting.get(runId);
    if (early) {
      this.waiting.delete(runId);
      for (const ws of early) if (ws.readyState === ws.OPEN) view.subscribe(ws);
    }
  }

  subscribe(runId: string, ws: WebSocket): void {
    const view = this.views.get(runId);
    if (view) {
      view.subscribe(ws);
      return;
    }
    let early = this.waiting.get(runId);
    if (!early) {
      early = new Set();
      this.waiting.set(runId, early);
    }
    const set = early;
    set.add(ws);
    ws.once('close', () => {
      set.delete(ws);
      if (set.size === 0 && this.waiting.get(runId) === set) this.waiting.delete(runId);
    });
    sendMessage(ws, { type: 'waiting' });
  }

  // The run ended (or its browser closed for good): its viewers are told and disconnected.
  end(runId: string): void {
    const view = this.views.get(runId);
    this.views.delete(runId);
    void view?.dispose();
    const early = this.waiting.get(runId);
    this.waiting.delete(runId);
    for (const ws of early ?? []) {
      sendMessage(ws, { type: 'ended' });
      ws.close(1000);
    }
  }

  // Runs with a view or a waiting viewer, for the tests that views don't outlive their runs.
  get size(): number {
    return this.views.size + this.waiting.size;
  }
}

// Runs as the live socket sees them: `read` in the run's workspace, live until the run is final.
export function runLiveSource(runs: RunService, views: RunLiveViews): LiveSource {
  return {
    level: 'read',
    async state(id) {
      try {
        const run = await runs.summary(id);
        return FINAL.has(run.status) ? 'ended' : 'live';
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return undefined;
        throw err;
      }
    },
    subscribe: (id, ws) => views.subscribe(id, ws),
  };
}
