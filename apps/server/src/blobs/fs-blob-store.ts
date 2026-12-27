import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { badRequest } from '../errors.ts';
import { assertSafeSegment, resolveInside } from '../util/safe-path.ts';
import type { BlobStore } from './blob-store.ts';

// Blobs as files under one directory (a volume in production).
export class FsBlobStore implements BlobStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private pathFor(key: string): string {
    const parts = key.split('/');
    if (parts.length !== 3) throw badRequest('Invalid blob key');
    return resolveInside(this.root, ...parts.map((p) => assertSafeSegment(p, 'blob key')));
  }

  async put(key: string, data: Buffer | Readable): Promise<void> {
    const target = this.pathFor(key);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    // Write to a temporary file, then rename: readers never see a half-written blob.
    const temp = `${target}.${crypto.randomUUID()}.tmp`;
    try {
      const source = Buffer.isBuffer(data) ? Readable.from([data]) : data;
      await pipeline(source, createWriteStream(temp, { mode: 0o600 }));
      await rename(temp, target);
    } catch (err) {
      await rm(temp, { force: true });
      throw err;
    }
  }

  async get(key: string): Promise<Readable | undefined> {
    const target = this.pathFor(key);
    try {
      const handle = await open(target, 'r');
      return handle.createReadStream();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}
