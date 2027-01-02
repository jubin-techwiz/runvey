// A FreeMarker (FTL) interpreter for previewing email templates, with no eval and nothing
// compiled to JavaScript. It covers the subset in the M4c spec (§5.5):
//   ${expr} with ! defaults and ?? checks; <#if>/<#elseif>/<#else>; <#list x as y> with
//   ?index, ?has_next and <#else>; <#assign>; <#-- comments -->; and the built-ins
//   ?upper_case ?lower_case ?cap_first ?trim ?length ?html ?string ?c ?no_esc.
// Anything else is shown as text with a warning naming it and its line; it is never run.
// Output from ${…} is HTML-escaped unless ?no_esc; the template's own markup is the page.

export type FtlWarning = { line: number; message: string };
export type FtlResult = { html: string; warnings: FtlWarning[] };

const MAX_ITERATIONS = 10_000;
const MAX_NESTING = 20;
const MAX_EXPRESSION_DEPTH = 100;
const MAX_WARNINGS = 100;

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// ---- Template tokens -------------------------------------------------------------------------

type Tok =
  | { t: 'text'; text: string; line: number }
  | { t: 'interp'; expr: string; raw: string; line: number }
  | { t: 'open'; name: string; params: string; raw: string; line: number; at: number }
  | { t: 'close'; name: string; raw: string; line: number }
  | { t: 'macro'; name: string; raw: string; line: number };

// The index just past the character that closes a construct starting at `from`, skipping quoted
// strings and nested brackets. -1 when it never closes.
function closingIndex(src: string, from: number, close: '>' | '}'): number {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') i++;
        i++;
      }
    } else if (c === '(' || c === '[' || (c === '{' && close === '}')) depth++;
    else if (c === ')' || c === ']' || (c === '}' && close === '}' && depth > 0)) depth--;
    else if (c === close && depth === 0) return i + 1;
  }
  return -1;
}

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = 1;
  const advance = (to: number) => {
    line += (src.slice(i, to).match(/\n/g) ?? []).length;
    i = to;
  };
  while (i < src.length) {
    const startLine = line;
    if (src.startsWith('<#--', i)) {
      const end = src.indexOf('-->', i + 4);
      advance(end === -1 ? src.length : end + 3);
      continue;
    }
    const rest = src.slice(i);
    const close = /^<\/#([\w.]*)\s*>/.exec(rest);
    if (close) {
      toks.push({ t: 'close', name: close[1] ?? '', raw: close[0], line: startLine });
      advance(i + close[0].length);
      continue;
    }
    const open = /^<#([A-Za-z_][\w]*)/.exec(rest);
    if (open) {
      const end = closingIndex(src, i + open[0].length, '>');
      if (end !== -1) {
        const raw = src.slice(i, end);
        const params = raw
          .slice(open[0].length, -1)
          .replace(/\/\s*$/, '')
          .trim();
        toks.push({ t: 'open', name: open[1] ?? '', params, raw, line: startLine, at: i });
        advance(end);
        continue;
      }
    }
    const call = /^<\/?@([\w.]*)/.exec(rest);
    if (call) {
      const end = closingIndex(src, i + call[0].length, '>');
      const stop = end === -1 ? src.length : end;
      toks.push({ t: 'macro', name: call[1] ?? '', raw: src.slice(i, stop), line: startLine });
      advance(stop);
      continue;
    }
    if (src.startsWith('${', i)) {
      const end = closingIndex(src, i + 2, '}');
      if (end !== -1) {
        toks.push({
          t: 'interp',
          expr: src.slice(i + 2, end - 1).trim(),
          raw: src.slice(i, end),
          line: startLine,
        });
        advance(end);
        continue;
      }
    }
    // Plain text up to the next thing that could start a construct.
    const next = src.slice(i + 1).search(/<\/?#|<\/?@|\$\{/);
    const stop = next === -1 ? src.length : i + 1 + next;
    toks.push({ t: 'text', text: src.slice(i, stop), line: startLine });
    advance(stop);
  }
  return toks;
}

// ---- Template tree ---------------------------------------------------------------------------

type Node =
  | { t: 'html'; html: string }
  | { t: 'interp'; expr: string; line: number }
  | { t: 'if'; branches: { cond: string | null; body: Node[] }[]; line: number }
  | { t: 'list'; params: string; body: Node[]; empty: Node[] | null; line: number }
  | { t: 'assign'; params: string; line: number };

const SUPPORTED = new Set(['if', 'elseif', 'else', 'list', 'assign']);

function parse(src: string, toks: Tok[], warn: (line: number, message: string) => void): Node[] {
  let p = 0;
  let aborted = false;
  const unsupported = (tok: Tok & { raw: string }, label: string): Node => {
    warn(tok.line, `${label} isn't supported here, so it's shown as text.`);
    return { t: 'html', html: escapeHtml(tok.raw) };
  };

  // Reads nodes until one of `stops` (else, elseif, /if…); returns the stop token, if any.
  function block(depth: number, stops: string[], opener?: { name: string; line: number }) {
    const nodes: Node[] = [];
    while (p < toks.length && !aborted) {
      const tok = toks[p] as Tok;
      if (tok.t === 'text') {
        nodes.push({ t: 'html', html: tok.text });
        p++;
      } else if (tok.t === 'interp') {
        nodes.push({ t: 'interp', expr: tok.expr, line: tok.line });
        p++;
      } else if (tok.t === 'macro') {
        nodes.push(unsupported(tok, `<@${tok.name}> (a macro call)`));
        p++;
      } else if (tok.t === 'close') {
        if (stops.includes(`/${tok.name}`)) return { nodes, stop: tok };
        p++;
        if (SUPPORTED.has(tok.name)) {
          warn(tok.line, `${tok.raw} doesn't close anything, so it's shown as text.`);
          nodes.push({ t: 'html', html: escapeHtml(tok.raw) });
        } else nodes.push(unsupported(tok, `</#${tok.name}>`));
      } else if (tok.name === 'else' || tok.name === 'elseif') {
        if (stops.includes(tok.name)) return { nodes, stop: tok };
        warn(tok.line, `<#${tok.name}> is outside an <#if>, so it's shown as text.`);
        nodes.push({ t: 'html', html: escapeHtml(tok.raw) });
        p++;
      } else if (tok.name === 'if' || tok.name === 'list') {
        if (depth + 1 > MAX_NESTING) {
          warn(tok.line, "Nesting deeper than 20 levels isn't run. The rest is shown as text.");
          nodes.push({ t: 'html', html: escapeHtml(src.slice(tok.at)) });
          aborted = true;
          break;
        }
        p++;
        const me = { name: tok.name, line: tok.line };
        if (tok.name === 'if') {
          const branches: { cond: string | null; body: Node[] }[] = [];
          let cond: string | null = tok.params;
          for (;;) {
            const r = block(depth + 1, ['elseif', 'else', '/if'], me);
            branches.push({ cond, body: r.nodes });
            if (!r.stop || r.stop.t === 'close') break;
            p++;
            if (r.stop.t !== 'open') break;
            cond = r.stop.name === 'else' ? null : r.stop.params;
          }
          if (toks[p]?.t === 'close') p++;
          nodes.push({ t: 'if', branches, line: tok.line });
        } else {
          const r = block(depth + 1, ['else', '/list'], me);
          let empty: Node[] | null = null;
          if (r.stop?.t === 'open') {
            p++;
            empty = block(depth + 1, ['/list'], me).nodes;
          }
          if (toks[p]?.t === 'close') p++;
          nodes.push({ t: 'list', params: tok.params, body: r.nodes, empty, line: tok.line });
        }
      } else if (tok.name === 'assign') {
        nodes.push({ t: 'assign', params: tok.params, line: tok.line });
        p++;
      } else {
        nodes.push(unsupported(tok, `<#${tok.name}>`));
        p++;
      }
    }
    if (opener && !aborted)
      warn(opener.line, `<#${opener.name}> is never closed with </#${opener.name}>.`);
    return { nodes, stop: null };
  }

  return block(0, []).nodes;
}

// ---- Expressions -----------------------------------------------------------------------------

const MISSING: unique symbol = Symbol('missing');
const UNSUPPORTED: unique symbol = Symbol('unsupported');
class Markup {
  readonly html: string;
  constructor(html: string) {
    this.html = html;
  }
}
type Value = unknown;

type ETok =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'name'; v: string }
  | { k: 'op'; v: string };

class ExprError extends Error {}

function lex(src: string): ETok[] {
  const out: ETok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ k: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let s = '';
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\') {
          const e = src[i + 1] ?? '';
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else s += src[i++];
      }
      if (i >= src.length) throw new ExprError();
      i++;
      out.push({ k: 'str', v: s });
      continue;
    }
    const name = /^[A-Za-z_][\w]*/.exec(src.slice(i));
    if (name) {
      out.push({ k: 'name', v: name[0] });
      i += name[0].length;
      continue;
    }
    const op = ['??', '!=', '==', '<=', '>=', '&&', '||'].find((o) => src.startsWith(o, i)) ?? c;
    if (op.length === 1 && !'?!=<>+-*/%()[].,'.includes(op)) throw new ExprError();
    out.push({ k: 'op', v: op });
    i += op.length;
  }
  return out;
}

type Ctx = {
  lookup: (name: string) => Value;
  loop: (name: string) => { index: number; hasNext: boolean } | undefined;
  warn: (message: string) => void;
};

type Expr = (ctx: Ctx) => Value;

const truthy = (v: Value) =>
  v !== MISSING && v !== UNSUPPORTED && v !== null && v !== false && v !== '' && v !== 0;
const isMissing = (v: Value) => v === MISSING || v === null || v === undefined;
const text = (v: Value): string =>
  v instanceof Markup
    ? v.html
    : typeof v === 'number'
      ? String(v)
      : typeof v === 'string'
        ? v
        : typeof v === 'boolean'
          ? String(v)
          : '';

const BUILTINS: Record<string, (v: Value, args: Value[]) => Value> = {
  upper_case: (v) => text(v).toUpperCase(),
  lower_case: (v) => text(v).toLowerCase(),
  cap_first: (v) => {
    const s = text(v);
    return s.charAt(0).toUpperCase() + s.slice(1);
  },
  trim: (v) => text(v).trim(),
  length: (v) =>
    Array.isArray(v)
      ? v.length
      : typeof v === 'object' && v !== null
        ? Object.keys(v).length
        : text(v).length,
  html: (v) => new Markup(escapeHtml(text(v))),
  no_esc: (v) => new Markup(text(v)),
  c: (v) => text(v),
  string: (v, args) =>
    typeof v === 'boolean' && args.length === 2 ? text(v ? args[0] : args[1]) : text(v),
};

// Recursive descent over the tokens; returns a function evaluated against a context.
function compile(src: string): Expr {
  const toks = lex(src);
  let p = 0;
  let depth = 0;
  const peek = (v?: string) => {
    const t = toks[p];
    return t && (v === undefined || ((t.k === 'op' || t.k === 'name') && t.v === v))
      ? t
      : undefined;
  };
  const eat = (v: string) => {
    if (!peek(v)) throw new ExprError();
    p++;
  };
  const deeper = () => {
    if (++depth > MAX_EXPRESSION_DEPTH) throw new ExprError();
  };

  function or(): Expr {
    let left = and();
    while (peek('||')) {
      p++;
      const l = left;
      const r = and();
      left = (c) => truthy(l(c)) || truthy(r(c));
    }
    return left;
  }
  function and(): Expr {
    let left = not();
    while (peek('&&')) {
      p++;
      const l = left;
      const r = not();
      left = (c) => truthy(l(c)) && truthy(r(c));
    }
    return left;
  }
  function not(): Expr {
    if (peek('!')) {
      p++;
      deeper();
      const e = not();
      return (c) => !truthy(e(c));
    }
    return compare();
  }
  function compare(): Expr {
    const left = add();
    const t = toks[p];
    const ops: Record<string, (a: number | string, b: number | string) => boolean> = {
      '==': (a, b) => a === b,
      '=': (a, b) => a === b,
      '!=': (a, b) => a !== b,
      '<': (a, b) => a < b,
      lt: (a, b) => a < b,
      '<=': (a, b) => a <= b,
      lte: (a, b) => a <= b,
      '>': (a, b) => a > b,
      gt: (a, b) => a > b,
      '>=': (a, b) => a >= b,
      gte: (a, b) => a >= b,
    };
    const fn = t && (t.k === 'op' || t.k === 'name') ? ops[t.v] : undefined;
    if (!fn) return left;
    p++;
    const right = add();
    return (c) => {
      const a = left(c);
      const b = right(c);
      const norm = (v: Value) => (typeof v === 'number' || typeof v === 'string' ? v : text(v));
      return fn(norm(a), norm(b));
    };
  }
  function add(): Expr {
    let left = mul();
    for (let t = peek(); t && t.k === 'op' && (t.v === '+' || t.v === '-'); t = peek()) {
      p++;
      const l = left;
      const r = mul();
      left =
        t.v === '+'
          ? (c) => {
              const a = l(c);
              const b = r(c);
              return typeof a === 'number' && typeof b === 'number' ? a + b : text(a) + text(b);
            }
          : (c) => Number(l(c)) - Number(r(c));
    }
    return left;
  }
  function mul(): Expr {
    let left = unary();
    for (let t = peek(); t && t.k === 'op' && '*/%'.includes(t.v) && t.v.length === 1; t = peek()) {
      p++;
      const l = left;
      const r = unary();
      const op = t.v;
      left = (c) => {
        const a = Number(l(c));
        const b = Number(r(c));
        return op === '*' ? a * b : op === '/' ? a / b : a % b;
      };
    }
    return left;
  }
  function unary(): Expr {
    if (peek('-')) {
      p++;
      deeper();
      const e = unary();
      return (c) => -Number(e(c));
    }
    return postfix(true);
  }
  function startsValue() {
    const t = toks[p];
    return !!t && (t.k !== 'op' || t.v === '(' || t.v === '[');
  }
  function postfix(allowDefault: boolean): Expr {
    let e = primary();
    let name = toks[p - 1]?.k === 'name' ? (toks[p - 1]?.v as string) : null;
    for (;;) {
      if (peek('.')) {
        p++;
        const t = toks[p++];
        if (t?.k !== 'name') throw new ExprError();
        const base = e;
        e = (c) => {
          const v = base(c);
          return v !== null && typeof v === 'object' && !Array.isArray(v) && Object.hasOwn(v, t.v)
            ? (v as Record<string, Value>)[t.v]
            : v === UNSUPPORTED
              ? UNSUPPORTED
              : MISSING;
        };
        name = null;
      } else if (peek('[')) {
        p++;
        const index = or();
        eat(']');
        const base = e;
        e = (c) => {
          const v = base(c);
          const k = index(c);
          if (Array.isArray(v) && typeof k === 'number') return k in v ? v[k] : MISSING;
          if (v !== null && typeof v === 'object' && typeof k === 'string' && Object.hasOwn(v, k))
            return (v as Record<string, Value>)[k];
          return v === UNSUPPORTED ? UNSUPPORTED : MISSING;
        };
        name = null;
      } else if (peek('??')) {
        p++;
        const base = e;
        e = (c) => !isMissing(base(c));
      } else if (peek('?')) {
        p++;
        const t = toks[p++];
        if (t?.k !== 'name') throw new ExprError();
        const args: Expr[] = [];
        if (peek('(')) {
          p++;
          while (!peek(')')) {
            args.push(or());
            if (peek(',')) p++;
            else break;
          }
          eat(')');
        }
        const base = e;
        const loopName = name;
        if (t.v === 'index' || t.v === 'has_next') {
          e = (c) => {
            const info = loopName ? c.loop(loopName) : undefined;
            if (!info) {
              c.warn(`?${t.v} only works on the variable of a <#list>.`);
              return UNSUPPORTED;
            }
            return t.v === 'index' ? info.index : info.hasNext;
          };
        } else {
          const fn = BUILTINS[t.v];
          e = (c) => {
            if (!fn) {
              c.warn(`?${t.v} isn't supported here, so the value is left empty.`);
              return UNSUPPORTED;
            }
            const v = base(c);
            if (v === MISSING || v === UNSUPPORTED) return v;
            return fn(
              v,
              args.map((a) => a(c)),
            );
          };
        }
        name = null;
      } else if (allowDefault && peek('!') && !peek('!=')) {
        p++;
        const base = e;
        const fallback: Expr | null = startsValue() ? postfix(false) : null;
        e = (c) => {
          const v = base(c);
          return isMissing(v) ? (fallback ? fallback(c) : '') : v;
        };
        name = null;
      } else return e;
    }
  }
  function primary(): Expr {
    const t = toks[p++];
    if (!t) throw new ExprError();
    if (t.k === 'num' || t.k === 'str') return () => t.v;
    if (t.k === 'name') {
      if (t.v === 'true') return () => true;
      if (t.v === 'false') return () => false;
      return (c) => c.lookup(t.v);
    }
    if (t.v === '(') {
      deeper();
      const e = or();
      eat(')');
      return e;
    }
    if (t.v === '[') {
      const items: Expr[] = [];
      while (!peek(']')) {
        items.push(or());
        if (peek(',')) p++;
        else break;
      }
      eat(']');
      return (c) => items.map((i) => i(c));
    }
    throw new ExprError();
  }

  const e = or();
  return Object.assign(e, { rest: toks.slice(p) }) as Expr;
}

function compileAll(src: string): Expr {
  const e = compile(src) as Expr & { rest: ETok[] };
  if (e.rest.length) throw new ExprError();
  return e;
}

// ---- Rendering -------------------------------------------------------------------------------

export function renderFtl(template: string, data: unknown): FtlResult {
  const warnings: FtlWarning[] = [];
  const warnAt = (line: number, message: string) => {
    if (warnings.length >= MAX_WARNINGS) return;
    if (!warnings.some((w) => w.line === line && w.message === message))
      warnings.push({ line, message });
  };
  const nodes = parse(template, tokenize(template), warnAt);
  const root: Record<string, Value> =
    data !== null && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, Value>)
      : {};
  const assigned = new Map<string, Value>();
  const scopes: { name: string; value: Value; index: number; hasNext: boolean }[] = [];
  let iterations = 0;
  let stopped = false;
  const cache = new Map<string, Expr | null>();

  const ctxAt = (line: number): Ctx => ({
    lookup: (name) => {
      for (let i = scopes.length - 1; i >= 0; i--)
        if (scopes[i]?.name === name) return scopes[i]?.value;
      if (assigned.has(name)) return assigned.get(name);
      return Object.hasOwn(root, name) ? root[name] : MISSING;
    },
    loop: (name) => {
      for (let i = scopes.length - 1; i >= 0; i--) {
        const s = scopes[i];
        if (s?.name === name) return { index: s.index, hasNext: s.hasNext };
      }
      return undefined;
    },
    warn: (message) => warnAt(line, message),
  });
  const evaluate = (src: string, line: number): Value => {
    let e = cache.get(src);
    if (e === undefined) {
      try {
        e = compileAll(src);
      } catch {
        e = null;
      }
      cache.set(src, e);
    }
    if (!e) {
      warnAt(line, `The expression "${src.slice(0, 80)}" couldn't be read.`);
      return UNSUPPORTED;
    }
    return e(ctxAt(line));
  };

  const run = (list: Node[]): string => {
    let out = '';
    for (const n of list) {
      if (n.t === 'html') out += n.html;
      else if (n.t === 'interp') {
        const v = evaluate(n.expr, n.line);
        if (isMissing(v))
          warnAt(n.line, `${n.expr} is missing. Add a default, as in \${${n.expr}!""}.`);
        else if (v instanceof Markup) out += v.html;
        else if (Array.isArray(v) || (typeof v === 'object' && v !== null))
          warnAt(n.line, `${n.expr} is a list or an object, not text, so it's left empty.`);
        else if (v !== UNSUPPORTED) out += escapeHtml(text(v));
      } else if (n.t === 'if') {
        for (const b of n.branches) {
          if (b.cond === null) {
            out += run(b.body);
            break;
          }
          const v = evaluate(b.cond, n.line);
          if (v === MISSING)
            warnAt(
              n.line,
              `${b.cond} is missing. Check it first with ??, as in <#if ${b.cond}??>.`,
            );
          if (truthy(v)) {
            out += run(b.body);
            break;
          }
        }
      } else if (n.t === 'list') {
        const m = /^([\s\S]+?)\s+as\s+([A-Za-z_]\w*)$/.exec(n.params);
        if (!m) {
          warnAt(n.line, `<#list ${n.params}> should read <#list things as thing>.`);
          continue;
        }
        const seq = evaluate(m[1] ?? '', n.line);
        const name = m[2] ?? '';
        if (seq === MISSING) warnAt(n.line, `${m[1]} is missing.`);
        const items = Array.isArray(seq) ? seq : [];
        if (!Array.isArray(seq) && seq !== MISSING && seq !== UNSUPPORTED)
          warnAt(n.line, `${m[1]} isn't a list, so there's nothing to repeat.`);
        if (items.length === 0 && n.empty) out += run(n.empty);
        for (let i = 0; i < items.length && !stopped; i++) {
          if (iterations >= MAX_ITERATIONS) {
            warnAt(n.line, 'Stopped after 10,000 loop repetitions.');
            stopped = true;
            break;
          }
          iterations++;
          scopes.push({ name, value: items[i], index: i, hasNext: i < items.length - 1 });
          out += run(n.body);
          scopes.pop();
        }
      } else if (n.t === 'assign') {
        const re = /\s*([A-Za-z_]\w*)\s*=\s*/y;
        let rest = n.params;
        while (rest.trim()) {
          re.lastIndex = 0;
          const m = re.exec(rest);
          if (!m) {
            warnAt(n.line, `<#assign ${n.params}> should read <#assign name = value>.`);
            break;
          }
          // The value runs to the next "name =" or the end.
          const after = rest.slice(m[0].length);
          const next = /\s+[A-Za-z_]\w*\s*=(?!=)/.exec(after);
          const src = next ? after.slice(0, next.index) : after;
          assigned.set(m[1] ?? '', evaluate(src.trim(), n.line));
          rest = next ? after.slice(next.index) : '';
        }
      }
    }
    return out;
  };

  const html = run(nodes);
  // In line order, whether found while reading the template or while running it.
  return { html, warnings: warnings.sort((a, b) => a.line - b.line) };
}
