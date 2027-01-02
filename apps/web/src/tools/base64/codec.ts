// Base64 in the browser (RFC 4648): the standard and URL-safe alphabets, padding on or off, and
// line wrapping. Decoding names the first problem and where it is, and never guesses.

export type Alphabet = 'standard' | 'url';
export type EncodeOptions = { alphabet: Alphabet; padding: boolean; wrap: 0 | 64 | 76 };
export type Decoded =
  | { ok: true; bytes: Uint8Array; alphabet: Alphabet }
  | { ok: false; message: string; index: number };

const STANDARD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Each character's value (both alphabets), -1 for anything else.
const VALUE = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) {
  VALUE[STANDARD.charCodeAt(i)] = i;
  VALUE[URL_SAFE.charCodeAt(i)] = i;
}

export function encode(bytes: Uint8Array, opts: EncodeOptions): string {
  const table = opts.alphabet === 'url' ? URL_SAFE : STANDARD;
  // Built in chunks: one string per 3 bytes would be slow, and spreading a big array into
  // String.fromCharCode overflows the stack.
  const parts: string[] = [];
  const CHUNK = 3 * 8192;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length);
    let out = '';
    for (let i = start; i < end; i += 3) {
      const a = bytes[i] ?? 0;
      const b = bytes[i + 1];
      const c = bytes[i + 2];
      const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
      out += table[(n >> 18) & 63];
      out += table[(n >> 12) & 63];
      out += b === undefined ? (opts.padding ? '=' : '') : table[(n >> 6) & 63];
      out += c === undefined ? (opts.padding ? '=' : '') : table[n & 63];
    }
    parts.push(out);
  }
  const text = parts.join('');
  if (!opts.wrap) return text;
  const lines: string[] = [];
  for (let i = 0; i < text.length; i += opts.wrap) lines.push(text.slice(i, i + opts.wrap));
  return lines.join('\n');
}

export function decode(input: string): Decoded {
  // Line breaks and spaces (wrapped output) are ignored; positions count the text as typed.
  const chars: number[] = [];
  const at: number[] = [];
  let kind: Alphabet | null = null;
  let padding = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i] ?? '';
    if (/\s/.test(ch)) continue;
    if (ch === '=') {
      padding++;
      at.push(i);
      continue;
    }
    const code = ch.charCodeAt(0);
    const value = code < 128 ? (VALUE[code] ?? -1) : -1;
    if (value === -1 || padding > 0)
      return {
        ok: false,
        message: `Invalid character "${ch}" at position ${i + 1}.`,
        index: i,
      };
    const chKind: Alphabet | null =
      ch === '+' || ch === '/' ? 'standard' : ch === '-' || ch === '_' ? 'url' : null;
    if (chKind) {
      if (kind && kind !== chKind)
        return {
          ok: false,
          message: `This mixes the standard alphabet (+ /) with the URL-safe one (- _) at position ${i + 1}.`,
          index: i,
        };
      kind = chKind;
    }
    chars.push(value);
    at.push(i);
  }
  const total = chars.length + padding;
  if (chars.length % 4 === 1)
    return {
      ok: false,
      message: `This is ${total} characters long, one more than whole Base64 allows. A character may be missing or extra.`,
      index: at.at(-1) ?? 0,
    };
  if (padding > 2 || (padding > 0 && total % 4 !== 0)) {
    const first = at[chars.length] ?? 0;
    return {
      ok: false,
      message: `The = padding at position ${first + 1} doesn't fit the length of this Base64.`,
      index: first,
    };
  }
  const bytes = new Uint8Array(Math.floor((chars.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < chars.length; i += 4) {
    const n =
      ((chars[i] ?? 0) << 18) |
      ((chars[i + 1] ?? 0) << 12) |
      ((chars[i + 2] ?? 0) << 6) |
      (chars[i + 3] ?? 0);
    if (o < bytes.length) bytes[o++] = (n >> 16) & 255;
    if (o < bytes.length) bytes[o++] = (n >> 8) & 255;
    if (o < bytes.length) bytes[o++] = n & 255;
  }
  return { ok: true, bytes, alphabet: kind ?? 'standard' };
}

export const textToBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

// The bytes as text when they are UTF-8; null for binary.
export function bytesToText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const DATA_URI = /^\s*data:([^;,]*)(?:;[^;,=]+=[^;,]*)*;base64,(.*)$/is;

export function parseDataUri(text: string): { mime: string; payload: string } | null {
  const m = DATA_URI.exec(text);
  if (!m) return null;
  return { mime: m[1]?.trim() || 'application/octet-stream', payload: (m[2] ?? '').trim() };
}

export const toDataUri = (mime: string, bytes: Uint8Array): string =>
  `data:${mime};base64,${encode(bytes, { alphabet: 'standard', padding: true, wrap: 0 })}`;
