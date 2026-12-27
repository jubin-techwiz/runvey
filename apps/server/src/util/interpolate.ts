import { randomUUID } from 'node:crypto';

const VAR_PATTERN = /\{\{\s*([\w.$-]+)\s*\}\}/g;

function lookup(key: string, ctx: Record<string, unknown>): unknown {
  if (key in ctx) return ctx[key];
  // Built in: a new value at every use.
  if (key === '$uuid') return randomUUID();
  // Dotted paths: a.b.c
  let cur: unknown = ctx;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

// Names of {{variables}} in value that have no value in ctx. interpolate() turns each into empty
// text silently ("Basic {{key}}" goes out as "Basic "), so callers use this to warn the user.
export function findUnresolved(
  value: unknown,
  ctx: Record<string, unknown>,
  found: Set<string> = new Set(),
): string[] {
  if (typeof value === 'string') {
    for (const m of value.matchAll(VAR_PATTERN)) {
      const name = m[1] as string;
      const v = lookup(name, ctx);
      if (v === undefined || v === null) found.add(name);
    }
  } else if (Array.isArray(value)) {
    for (const v of value) findUnresolved(v, ctx, found);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) findUnresolved(v, ctx, found);
  }
  return [...found];
}

export function unresolvedWarning(names: string[]): string[] {
  if (names.length === 0) return [];
  const list = names.map((n) => `{{${n}}}`).join(', ');
  return names.length === 1
    ? [
        `The variable ${list} has no value, so it was replaced with empty text. Define it in the environment.`,
      ]
    : [
        `The variables ${list} have no value, so they were replaced with empty text. Define them in the environment.`,
      ];
}

export function interpolateString(input: string, ctx: Record<string, unknown>): string {
  return input.replace(VAR_PATTERN, (_match, key: string) => {
    const v = lookup(key, ctx);
    if (v === undefined || v === null) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

export function interpolate<T>(value: T, ctx: Record<string, unknown>): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return interpolateString(value, ctx) as T;
  if (Array.isArray(value)) return value.map((v) => interpolate(v, ctx)) as T;
  if (typeof value === 'object') {
    // fromEntries defines own keys, so a key such as __proto__ from user input stays a plain key.
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, ctx)])) as T;
  }
  return value;
}
