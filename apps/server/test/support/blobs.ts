import { Readable } from 'node:stream';
import type { BlobStore } from '../../src/blobs/blob-store.ts';

// Blobs kept in memory, for tests.
export class MemoryBlobStore implements BlobStore {
  readonly data = new Map<string, Buffer>();

  async put(key: string, data: Buffer | Readable): Promise<void> {
    if (Buffer.isBuffer(data)) {
      this.data.set(key, data);
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of data) chunks.push(chunk as Buffer);
    this.data.set(key, Buffer.concat(chunks));
  }

  async get(key: string): Promise<Readable | undefined> {
    const found = this.data.get(key);
    return found ? Readable.from([found]) : undefined;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}
