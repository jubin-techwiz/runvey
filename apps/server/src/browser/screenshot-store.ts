import type { Readable } from 'node:stream';
import type { BlobStore } from '../blobs/blob-store.ts';
import type { Db } from '../db/client.ts';
import { type DeletedRun, RunRepository } from '../repositories/run-repository.ts';
import type { ScreenshotMeta, ScreenshotSink } from './screenshot-sink.ts';

// Run screenshots in the blob store, under <workspaceId>/screenshot/<runId>-<n>. The run row
// numbers them (1, 2, 3…) and caps them per run; the step caps them per step. Pictures can't be
// scrubbed of secrets the way text is (docs/deployment/docker.md).

export const SCREENSHOTS_PER_RUN = 300;
export const SCREENSHOTS_PER_STEP = 50;

type Logger = { warn(obj: object, msg: string): void };

const keyOf = (workspaceId: string, runId: string, n: number) =>
  `${workspaceId}/screenshot/${runId}-${n}`;

export class ScreenshotStore implements ScreenshotSink {
  private readonly blobs: BlobStore;
  private readonly runs: RunRepository;
  private readonly perRun: number;
  // The most one run keeps.
  get limit(): number {
    return this.perRun;
  }
  private readonly logger: Logger | undefined;

  constructor(opts: { blobs: BlobStore; db: Db; perRun?: number; logger?: Logger }) {
    this.blobs = opts.blobs;
    this.runs = new RunRepository(opts.db);
    this.perRun = opts.perRun ?? SCREENSHOTS_PER_RUN;
    this.logger = opts.logger;
  }

  // In the run's workspace context. null once the run has its limit; a failed write throws.
  async add(runId: string, jpeg: Buffer, meta: ScreenshotMeta): Promise<number | null> {
    const n = await this.runs.nextScreenshot(runId, this.perRun);
    if (n === null) return null;
    await this.blobs.put(keyOf(meta.workspaceId, runId, n), jpeg);
    return n;
  }

  // Screenshot n of a run in this workspace; undefined for anything else.
  async get(runId: string, n: number): Promise<Readable | undefined> {
    const run = await this.runs.find(runId);
    if (!run || !Number.isSafeInteger(n) || n < 1 || n > run.screenshotCount) return undefined;
    return this.blobs.get(keyOf(run.workspaceId, runId, n));
  }

  // Best effort: a blob that can't be deleted is logged, never an error for the caller.
  async deleteRuns(workspaceId: string, deleted: readonly DeletedRun[]): Promise<void> {
    for (const run of deleted) {
      for (let n = 1; n <= run.screenshotCount; n += 1) {
        await this.blobs
          .delete(keyOf(workspaceId, run.id, n))
          .catch((err: unknown) =>
            this.logger?.warn({ err, runId: run.id, n }, 'could not delete a screenshot'),
          );
      }
    }
  }
}
