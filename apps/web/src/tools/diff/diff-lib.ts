// Diff Studio's JSON side: a lossless parser (numbers keep the digits they were written with),
// formatting with or without sorted keys, and a structural diff by JSON path.

// A number as written: 12345678901234567890 and 19.00 stay exactly that.
export class JsonNumber {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

export type JsonValue =
  null | boolean | string | JsonNumber | JsonValue[] | { [key: string]: JsonValue };

const MAX_DEPTH = 500;

class ParseError extends Error {
  readonly at: number;
  constructor(at: number, message: string) {
    super(message);
    this.at = at;
  }
}

function lineAndColumn(text: string, at: number) {
  const before = text.slice(0, at);
  const line = before.split('\n').length;
  return { line, column: at - before.lastIndexOf('\n') };
}

// Strict JSON (RFC 8259), into plain arrays, null-prototype objects and JsonNumber.
export function parseJson(
  text: string,
): { ok: true; value: JsonValue } | { ok: false; message: string } {
  let i = 0;
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i] as string)) i++;
  };
  const fail = (message: string): never => {
    throw new ParseError(i, message);
  };

  const string = (): string => {
    i++; // opening quote
    let out = '';
    while (i < text.length) {
      const c = text[i] as string;
      if (c === '"') {
        i++;
        return out;
      }
      if (c < ' ') fail('a line break or control character inside a string. Write it as \\n.');
      if (c === '\\') {
        const e = text[i + 1];
        const simple: Record<string, string> = {
          '"': '"',
          '\\': '\\',
          '/': '/',
          b: '\b',
          f: '\f',
          n: '\n',
          r: '\r',
          t: '\t',
        };
        if (e !== undefined && e in simple) {
          out += simple[e];
          i += 2;
        } else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          out += String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else fail('an escape that JSON doesn’t have.');
      } else {
        out += c;
        i++;
      }
    }
    i = text.length;
    return fail('a string that never ends.');
  };

  const value = (depth: number): JsonValue => {
    if (depth > MAX_DEPTH) fail('nesting deeper than 500 levels.');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj: { [key: string]: JsonValue } = Object.create(null);
      ws();
      if (text[i] === '}') {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail('expected a key in double quotes.');
        const key = string();
        ws();
        if (text[i] !== ':') fail('expected : after the key.');
        i++;
        obj[key] = value(depth + 1);
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return obj;
        }
        fail('expected , or }.');
      }
    }
    if (c === '[') {
      i++;
      const arr: JsonValue[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        fail('expected , or ].');
      }
    }
    if (c === '"') return string();
    const rest = text.slice(i);
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(rest);
    if (num?.[0]) {
      i += num[0].length;
      return new JsonNumber(num[0]);
    }
    for (const [word, v] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (rest.startsWith(word)) {
        i += word.length;
        return v;
      }
    }
    return fail('expected a value.');
  };

  try {
    const v = value(0);
    ws();
    if (i < text.length) fail('more text after the JSON value.');
    return { ok: true, value: v };
  } catch (err) {
    if (!(err instanceof ParseError)) throw err;
    const { line, column } = lineAndColumn(text, Math.min(err.at, text.length));
    return { ok: false, message: `Line ${line}, column ${column}: ${err.message}` };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof JsonNumber);

function stringify(v: unknown, sortKeys: boolean, indent: string | null, depth = 0): string {
  const pad = indent === null ? '' : `\n${indent.repeat(depth + 1)}`;
  const end = indent === null ? '' : `\n${indent.repeat(depth)}`;
  if (v instanceof JsonNumber) return v.text;
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    return `[${v.map((x) => pad + stringify(x, sortKeys, indent, depth + 1)).join(',')}${end}]`;
  }
  if (isObject(v)) {
    const keys = Object.keys(v);
    if (sortKeys) keys.sort();
    if (keys.length === 0) return '{}';
    const colon = indent === null ? ':' : ': ';
    return `{${keys.map((k) => `${pad}${JSON.stringify(k)}${colon}${stringify(v[k], sortKeys, indent, depth + 1)}`).join(',')}${end}}`;
  }
  return JSON.stringify(String(v));
}

export function normaliseJson(
  text: string,
  opts: { sortKeys: boolean },
): { ok: true; text: string } | { ok: false; message: string } {
  const r = parseJson(text);
  return r.ok ? { ok: true, text: stringify(r.value, opts.sortKeys, '  ') } : r;
}

// A value as one line, for the structural list.
export function display(v: unknown): string {
  if (v === undefined) return '';
  const s = stringify(v, false, null);
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
}

export type StructuralChange = {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
};

const numberText = (v: unknown) =>
  v instanceof JsonNumber ? v.text : typeof v === 'number' ? String(v) : null;

// Numbers are equal when they're the same number, however written (19.0 and 19.00).
function numbersEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (/^-?\d+$/.test(a) && /^-?\d+$/.test(b)) return BigInt(a) === BigInt(b);
  return Number(a) === Number(b);
}

const keyPath = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

export function structuralDiff(a: unknown, b: unknown, path = '$'): StructuralChange[] {
  const na = numberText(a);
  const nb = numberText(b);
  if (na !== null && nb !== null)
    return numbersEqual(na, nb) ? [] : [{ path, kind: 'changed', before: a, after: b }];
  if (Array.isArray(a) && Array.isArray(b)) {
    const out: StructuralChange[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const p = `${path}[${i}]`;
      if (i >= a.length) out.push({ path: p, kind: 'added', after: b[i] });
      else if (i >= b.length) out.push({ path: p, kind: 'removed', before: a[i] });
      else out.push(...structuralDiff(a[i], b[i], p));
    }
    return out;
  }
  if (isObject(a) && isObject(b)) {
    const out: StructuralChange[] = [];
    for (const k of Object.keys(a)) {
      const p = keyPath(path, k);
      if (Object.hasOwn(b, k)) out.push(...structuralDiff(a[k], b[k], p));
      else out.push({ path: p, kind: 'removed', before: a[k] });
    }
    for (const k of Object.keys(b))
      if (!Object.hasOwn(a, k)) out.push({ path: keyPath(path, k), kind: 'added', after: b[k] });
    return out;
  }
  return a === b ? [] : [{ path, kind: 'changed', before: a, after: b }];
}
