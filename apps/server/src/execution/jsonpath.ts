import { JSONPath } from 'jsonpath-plus';

// Every match of a JSONPath expression; [] when there is no data or the expression is bad.
// Filter expressions use the library's own safe evaluator, never JavaScript eval, because paths
// come from people and imported files.
export function jsonQuery(data: unknown, path: string): unknown[] {
  if (data === null || data === undefined) return [];
  try {
    const found = JSONPath({ path, json: data as object, wrap: true, eval: 'safe' });
    return Array.isArray(found) ? found : [];
  } catch {
    return [];
  }
}

export function jsonFirst(data: unknown, path: string): unknown {
  return jsonQuery(data, path)[0];
}

// A response body as JSON when it parses, whatever its content type says; otherwise undefined.
export function parseJsonBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

// A matched value as text: strings as they are, everything else as JSON.
export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}
