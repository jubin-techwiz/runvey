import { RECORDING_NETWORK_LIMIT, type RecordedEntry } from './network-recorder.ts';

// Runs started to capture their API calls for a draft (POST /api-drafts/capture-run). Their browser
// keeps as many calls as a recording does, and each browser step hands over what its browser sent,
// unmasked, with the secret values it used so the draft can scrub them. Held only until the capture
// is taken, straight after the run ends.

export type CapturedStep = {
  // The browser step the calls are grouped under; `at` is when it started.
  action: { key: string; label: string; at: number };
  entries: RecordedEntry[];
  secretValues: string[];
};
export type Capture = { steps: CapturedStep[]; droppedApi: number };

export class NetworkCaptures {
  private readonly runs = new Map<string, Capture>();

  begin(runId: string): void {
    this.runs.set(runId, { steps: [], droppedApi: 0 });
  }

  // The network log limit for the run's browser, when it is capturing.
  limitFor(runId: string): number | undefined {
    return this.runs.has(runId) ? RECORDING_NETWORK_LIMIT : undefined;
  }

  add(runId: string, step: CapturedStep, droppedApi: number): void {
    const capture = this.runs.get(runId);
    if (!capture) return;
    capture.steps.push(step);
    capture.droppedApi = Math.max(capture.droppedApi, droppedApi);
  }

  // What the run captured, forgotten once taken.
  take(runId: string): Capture | undefined {
    const capture = this.runs.get(runId);
    this.runs.delete(runId);
    return capture;
  }
}
