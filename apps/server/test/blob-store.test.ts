import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { FsBlobStore } from '../src/blobs/fs-blob-store.ts';
import { HttpError } from '../src/errors.ts';
import { assertSafeSegment, resolveInside, toSafeFileSegment } from '../src/util/safe-path.ts';

const store = () => new FsBlobStore(mkdtempSync(join(tmpdir(), 'runvey-blobs-')));

describe('blob store', () => {
  it('blob round-trip', async () => {
    const s = store();
    await s.put('ws1/specs/abc', Buffer.from('hello'));
    const out = await s.get('ws1/specs/abc');
    expect(out && (await text(out))).toBe('hello');
  });

  it('streams in and deletes', async () => {
    const s = store();
    await s.put('ws1/specs/s1', Readable.from(['a', 'b']));
    expect(await text((await s.get('ws1/specs/s1')) as Readable)).toBe('ab');
    await s.delete('ws1/specs/s1');
    expect(await s.get('ws1/specs/s1')).toBeUndefined();
    await expect(s.delete('ws1/specs/s1')).resolves.toBeUndefined();
  });

  it('missing blob is undefined', async () => {
    expect(await store().get('ws1/specs/none')).toBeUndefined();
  });

  it('blob keys reject traversal', async () => {
    const s = store();
    for (const key of [
      '../x/y',
      'ws1/../../etc',
      'ws1/specs',
      'ws1/specs/a/b',
      'ws1/sp ecs/a',
      '',
    ]) {
      await expect(s.put(key, Buffer.from('x')), key).rejects.toThrow(HttpError);
    }
  });
});

describe('safe paths', () => {
  it('segments allow ids only', () => {
    expect(assertSafeSegment('a-B_9')).toBe('a-B_9');
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a.b', 'x'.repeat(129), 7]) {
      expect(() => assertSafeSegment(bad)).toThrow(HttpError);
    }
  });

  it('resolveInside stays strictly inside', () => {
    expect(resolveInside('/data', 'a', 'b')).toBe(join('/data', 'a', 'b'));
    expect(() => resolveInside('/data', '..', 'etc')).toThrow(HttpError);
    expect(() => resolveInside('/data')).toThrow(HttpError);
    expect(() => resolveInside('/data', '../data-other')).toThrow(HttpError);
  });

  it('file segments are sanitised', () => {
    expect(toSafeFileSegment('my spec.yaml')).toBe('my_spec_yaml');
    expect(toSafeFileSegment('')).toBe('_');
  });
});
