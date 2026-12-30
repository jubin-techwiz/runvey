import type { Recording, RecordingEvent } from '@runvey/contracts';
import type { BrowserContext, Page } from 'playwright-core';
import type { NetworkRecorder } from '../browser/network-recorder.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { RecordingLiveView } from './recording-live-view.ts';

// Recordings live in memory, on the server that holds their browser: they're working state for a
// few minutes or hours, not records. Each belongs to one workspace, and is found only from that
// workspace (another workspace's id is the same as no id).

export type RecordingEntry = {
  workspaceId: string;
  recording: Recording;
  // Values typed into password fields, by event seq: kept here for the draft, never sent out.
  typed: Map<number, string>;
  // JPEG screenshots, by event seq.
  shots: Map<number, Buffer>;
  // Every API call the browser made, for drafts.
  network: NetworkRecorder | undefined;
  // While it's recording.
  browser: { context: BrowserContext; page: Page } | undefined;
  live: RecordingLiveView;
  listeners: Set<(event: RecordingEvent) => void>;
};

export class RecordingStore {
  private readonly entries = new Map<string, RecordingEntry>();

  add(entry: RecordingEntry): void {
    this.entries.set(entry.recording.id, entry);
  }

  // The recording, in the current workspace.
  find(id: string): RecordingEntry | undefined {
    const entry = this.entries.get(id);
    return entry && entry.workspaceId === requireWorkspace('Recordings').workspaceId
      ? entry
      : undefined;
  }

  // Any workspace's, for the server's own housekeeping (expiry, the browser going away).
  byId(id: string): RecordingEntry | undefined {
    return this.entries.get(id);
  }

  delete(id: string): void {
    this.entries.delete(id);
  }

  all(): RecordingEntry[] {
    return [...this.entries.values()];
  }

  // Recordings holding a browser.
  get open(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.browser) n += 1;
    return n;
  }

  emit(entry: RecordingEntry, event: RecordingEvent): void {
    for (const listener of entry.listeners) {
      try {
        listener(event);
      } catch {
        // one stream's failure isn't the recording's
      }
    }
  }
}
