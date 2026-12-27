import type { Readable } from 'node:stream';

// Large files kept outside the database (imported definitions, later screenshots and traces).
// Keys are "<workspaceId>/<kind>/<id>", each part letters, digits, _ or -.
export interface BlobStore {
  put(key: string, data: Buffer | Readable): Promise<void>;
  get(key: string): Promise<Readable | undefined>;
  delete(key: string): Promise<void>;
}
