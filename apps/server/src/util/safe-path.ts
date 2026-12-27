import path from 'node:path';
import { badRequest } from '../errors.ts';

// Ids and file names that arrive over HTTP (or inside imported files) must never climb out of the
// directory they belong in. Express decodes %2F in route params, so a bare path.join(base, id) is not safe.

// Letters, digits, _ and - only: no dots and no separators.
const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;

export function assertSafeSegment(value: unknown, label = 'id'): string {
  if (typeof value !== 'string' || !SAFE_SEGMENT.test(value)) throw badRequest(`Invalid ${label}`);
  return value;
}

// Makes any string usable as part of a file name (never as a path).
export function toSafeFileSegment(value: unknown): string {
  return (
    String(value ?? '')
      .replace(/[^A-Za-z0-9_-]/g, '_')
      .slice(0, 64) || '_'
  );
}

// Joins segments onto base and guarantees the result is strictly inside base: never base itself,
// and never a sibling that only shares its prefix.
export function resolveInside(base: string, ...segments: string[]): string {
  const root = path.resolve(base);
  const full = path.resolve(root, ...segments);
  if (!full.startsWith(root + path.sep)) throw badRequest('Invalid path');
  return full;
}
