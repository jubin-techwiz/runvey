import { jsonrepair } from 'jsonrepair';
import { parseJson } from './diff-lib.ts';

// JSON repair, in the browser only: jsonrepair fixes the text; a scan of the original lists
// what it fixed, line by line, so nothing changes without being named.

export const NOT_JSON = "This doesn't look like JSON.";

export type Repaired =
  { ok: true; text: string; changes: string[] } | { ok: false; message: typeof NOT_JSON };

const PYTHONISH: Record<string, string> = {
  True: 'true',
  False: 'false',
  None: 'null',
  undefined: 'null',
  NaN: 'null',
};

type Frame = { type: 'obj' | 'arr'; expect: 'key' | 'colon' | 'value' | 'comma' };

// What the repair will change, and how many top-level values there are.
function scan(text: string): { changes: string[]; values: number } {
  const changes: string[] = [];
  const note = (line: number, what: string) => {
    const message = `Line ${line}: ${what}`;
    if (!changes.includes(message)) changes.push(message);
  };
  const stack: Frame[] = [];
  let values = 0;
  let line = 1;
  let i = 0;
  const top = () => stack[stack.length - 1];
  const valueDone = () => {
    const f = top();
    if (!f) values++;
    else if (f.type === 'obj') f.expect = f.expect === 'key' ? 'colon' : 'comma';
  };
  // Skip spaces and comments from j, counting nothing; returns the next significant index.
  const skip = (j: number) => {
    for (;;) {
      while (j < text.length && /\s/.test(text[j] as string)) j++;
      if (text.startsWith('//', j)) {
        while (j < text.length && text[j] !== '\n') j++;
      } else if (text.startsWith('/*', j)) {
        const close = text.indexOf('*/', j + 2);
        j = close === -1 ? text.length : close + 2;
      } else return j;
    }
  };

  while (i < text.length) {
    const c = text[i] as string;
    if (c === '\n') {
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (text.startsWith('//', i)) {
      note(line, 'comment removed');
      while (i < text.length && text[i] !== '\n') i++;
    } else if (text.startsWith('/*', i)) {
      note(line, 'comment removed');
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      line += (text.slice(i, end).match(/\n/g) ?? []).length;
      i = end;
    } else if (c === '"' || c === "'") {
      if (c === "'") note(line, 'single quotes changed to double quotes');
      i++;
      while (i < text.length && text[i] !== c) {
        if (text[i] === '\\') i++;
        else if (text[i] === '\n') line++;
        i++;
      }
      i++;
      valueDone();
    } else if (c === '{' || c === '[') {
      if (!top()) values++;
      stack.push({ type: c === '{' ? 'obj' : 'arr', expect: c === '{' ? 'key' : 'value' });
      i++;
    } else if (c === '}' || c === ']') {
      stack.pop();
      const f = top();
      if (f?.type === 'obj') f.expect = 'comma';
      i++;
    } else if (c === ',') {
      const next = text[skip(i + 1)];
      if (next === '}' || next === ']') note(line, 'trailing comma removed');
      const f = top();
      if (f?.type === 'obj') f.expect = 'key';
      i++;
    } else if (c === ':') {
      const f = top();
      if (f?.type === 'obj') f.expect = 'value';
      i++;
    } else {
      const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(i))?.[0];
      if (word) {
        const f = top();
        if (f?.type === 'obj' && f.expect === 'key') note(line, `key ${word} quoted`);
        else if (word in PYTHONISH) note(line, `${word} changed to ${PYTHONISH[word]}`);
        i += word.length;
        valueDone();
      } else {
        const num = /^-?[\d.]+([eE][+-]?\d+)?/.exec(text.slice(i))?.[0];
        if (num) {
          i += num.length;
          valueDone();
        } else i++;
      }
    }
  }
  return { changes, values };
}

// The first significant character, past spaces and comments.
function firstSignificant(text: string): string | undefined {
  const stripped = text.replace(/^(\s|\/\/[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)*/, '');
  return stripped[0];
}

export function repair(text: string): Repaired {
  const first = firstSignificant(text);
  if (first !== '{' && first !== '[') return { ok: false, message: NOT_JSON };
  if (parseJson(text).ok) return { ok: true, text, changes: [] };
  let fixed: string;
  try {
    fixed = jsonrepair(text);
  } catch {
    return { ok: false, message: NOT_JSON };
  }
  if (!parseJson(fixed).ok) return { ok: false, message: NOT_JSON };
  const { changes, values } = scan(text);
  if (values > 1) changes.push(`${values} values wrapped in an array`);
  if (changes.length === 0) changes.push('Small fixes to make it valid JSON');
  return { ok: true, text: fixed, changes };
}
