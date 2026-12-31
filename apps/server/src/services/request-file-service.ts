import path from 'node:path';
import type { Readable } from 'node:stream';
import type { RequestFile } from '@runvey/contracts';
import type { BlobStore } from '../blobs/blob-store.ts';
import type { Db } from '../db/client.ts';
import { HttpError, notFound } from '../errors.ts';
import {
  RequestFileRepository,
  type RequestFileRow,
} from '../repositories/request-file-repository.ts';

// A file nothing refers to is kept this long after upload, so one being added to a request that
// isn't saved yet doesn't vanish.
export const UNREFERENCED_KEEP_MS = 24 * 60 * 60 * 1000;

export const tooLargeMessage = (maxBytes: number) =>
  `Each file must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`;

// The last part of a path, with quotes, line breaks and other control characters replaced, so
// the name is safe in a Content-Disposition header.
export function safeFilename(raw: string): string {
  const base = path.posix.basename(raw.replaceAll('\\', '/'));
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
  const cleaned = base.replace(/["\u0000-\u001f\u007f]/g, '_').trim();
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'file' : cleaned.slice(0, 255);
}

const keyOf = (workspaceId: string, id: string) => `${workspaceId}/request-file/${id}`;

const toFile = (row: RequestFileRow): RequestFile => ({
  id: row.id,
  filename: row.filename,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  createdAt: row.createdAt.toISOString(),
});

async function bytesOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

// Uploaded files for API requests: stored in the blob store, described in the database.
export class RequestFileService {
  private readonly db: Db;
  private readonly blobs: BlobStore;
  readonly maxBytes: number;

  constructor(db: Db, blobs: BlobStore, opts: { maxBytes: number }) {
    this.db = db;
    this.blobs = blobs;
    this.maxBytes = opts.maxBytes;
  }

  async upload(input: {
    filename: string;
    contentType: string | undefined;
    data: Buffer;
    userId: string | null;
  }): Promise<RequestFile> {
    // A repeated query parameter or header can arrive as an array; only a single string is used.
    if (typeof input.filename !== 'string')
      throw new HttpError(400, 'VALIDATION_FAILED', 'Give the file one name.');
    if (input.contentType !== undefined && typeof input.contentType !== 'string')
      throw new HttpError(400, 'VALIDATION_FAILED', 'Give the file one type.');
    if (input.data.length > this.maxBytes) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', tooLargeMessage(this.maxBytes));
    }
    const repo = new RequestFileRepository(this.db);
    const row = await repo.add({
      filename: safeFilename(input.filename),
      contentType: input.contentType?.trim() || 'application/octet-stream',
      sizeBytes: input.data.length,
      createdBy: input.userId,
    });
    try {
      await this.blobs.put(keyOf(row.workspaceId, row.id), input.data);
    } catch (err) {
      await repo.delete(row.id);
      throw err;
    }
    return toFile(row);
  }

  async get(id: string): Promise<RequestFile> {
    const row = await new RequestFileRepository(this.db).findById(id);
    if (!row) throw notFound('File not found');
    return toFile(row);
  }

  // The file's bytes, if it is in the current workspace and still stored.
  async read(id: string): Promise<Buffer | undefined> {
    const row = await new RequestFileRepository(this.db).findById(id);
    if (!row) return undefined;
    const stream = await this.blobs.get(keyOf(row.workspaceId, row.id));
    return stream ? bytesOf(stream) : undefined;
  }

  // Deletes files in every workspace that are over a day old and that nothing refers to: no test
  // case, workflow or kept workflow version. Returns how many went.
  async sweep(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - UNREFERENCED_KEEP_MS);
    const rows = await RequestFileRepository.unreferencedBefore(this.db, cutoff);
    await RequestFileRepository.deleteIds(
      this.db,
      rows.map((r) => r.id),
    );
    for (const row of rows) await this.blobs.delete(keyOf(row.workspaceId, row.id));
    return rows.length;
  }
}
