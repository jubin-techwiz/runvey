import type { BrowserScreenshot } from '@runvey/contracts';

// Where a browser step's screenshots go. add() returns the screenshot's number in the run, or null
// when it wasn't kept (a limit was reached, or storing failed).

export type ScreenshotMeta = {
  workspaceId: string;
  name: string;
  actionIndex: number | null;
  kind: BrowserScreenshot['kind'];
};

export type ScreenshotSink = {
  add(runId: string, jpeg: Buffer, meta: ScreenshotMeta): Promise<number | null>;
};

// Keeps nothing.
export const discardScreenshots: ScreenshotSink = { add: async () => null };

// Keeps them in memory, numbered per run (tests).
export class MemoryScreenshots implements ScreenshotSink {
  private readonly runs = new Map<string, { jpeg: Buffer; meta: ScreenshotMeta }[]>();

  async add(runId: string, jpeg: Buffer, meta: ScreenshotMeta): Promise<number> {
    const list = this.runs.get(runId) ?? [];
    list.push({ jpeg, meta });
    this.runs.set(runId, list);
    return list.length;
  }

  list(runId: string): { jpeg: Buffer; meta: ScreenshotMeta }[] {
    return this.runs.get(runId) ?? [];
  }
}
