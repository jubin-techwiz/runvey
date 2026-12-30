import type { Assertion } from '@runvey/contracts';

// What a recorded response is checked against: its status and, unless `reduced`, that each stable
// top-level field of a JSON object is still there. Only existence, never a value, so ids,
// timestamps and counts can't make the workflow flaky.

// A key that is itself an id, a timestamp or a hash (a map keyed by id) changes with the data.
const VOLATILE_KEY =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{6,}|[0-9a-f]{16,})$/i;
const MAX_SHAPE_KEYS = 12;

const pathOf = (key: string) =>
  /^[A-Za-z_]\w*$/.test(key) ? `$.${key}` : `$['${key.replace(/'/g, "\\'")}']`;

export function assertionsFor(status: number, body: unknown, reduced: boolean): Assertion[] {
  const out: Assertion[] = [{ type: 'status', op: 'equals', expected: status }];
  if (reduced || !body || typeof body !== 'object' || Array.isArray(body)) return out;
  const keys = Object.keys(body).filter((k) => !VOLATILE_KEY.test(k));
  for (const key of keys.slice(0, MAX_SHAPE_KEYS)) {
    out.push({
      type: 'jsonpath',
      jsonPath: pathOf(key),
      op: 'exists',
      name: `Response has "${key}"`,
    });
  }
  return out;
}
