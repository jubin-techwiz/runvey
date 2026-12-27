import {
  newQuickJSWASMModule,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten';

// Runs user-written JavaScript expressions inside QuickJS compiled to WebAssembly: a separate
// engine with its own globals, heap and stack. Nothing of Node is reachable from inside it: no
// process, require, fetch, file system or network, and no Function('return this')() escape.
//
// Hard limits stop a runaway script from freezing or exhausting the server: a wall-clock deadline,
// a heap cap and a stack cap. Values go in as JSON text, so no live host object is ever shared.

const TIME_LIMIT_MS = 1_000;
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const STACK_LIMIT_BYTES = 512 * 1024;
const MAX_RESULT_CHARS = 2_000_000;

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends ' +
    'false finally for function if import in instanceof new null return super switch this throw ' +
    'true try typeof var void while with yield let static await implements interface package ' +
    'private protected public arguments eval undefined NaN Infinity ' +
    // names the prelude defines
    'vars console btoa atob'
  ).split(' '),
);

// Small helpers that Node has but a bare engine doesn't; defined inside the engine.
const PRELUDE = `
var console = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
var btoa = function (s) {
  var c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', str = String(s), out = '';
  for (var i = 0; i < str.length; i += 3) {
    var a = str.charCodeAt(i), b = str.charCodeAt(i + 1), d = str.charCodeAt(i + 2);
    if (a > 255 || b > 255 || d > 255) throw new Error('btoa: character out of range');
    var n = (a << 16) | ((b || 0) << 8) | (d || 0);
    out += c[(n >> 18) & 63] + c[(n >> 12) & 63] + (isNaN(b) ? '=' : c[(n >> 6) & 63]) + (isNaN(d) ? '=' : c[n & 63]);
  }
  return out;
};
var atob = function (s) {
  var c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', str = String(s).replace(/=+$/, ''), out = '', bits = 0, acc = 0;
  for (var i = 0; i < str.length; i++) {
    var v = c.indexOf(str[i]);
    if (v < 0) throw new Error('atob: invalid character');
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out += String.fromCharCode((acc >> bits) & 255); }
  }
  return out;
};
`;

// Turns an engine error handle into a host Error and releases the handle.
function toError(vm: QuickJSContext, handle: QuickJSHandle): Error {
  const dumped = vm.dump(handle) as { name?: string; message?: string } | string;
  handle.dispose();
  const message =
    typeof dumped === 'string'
      ? dumped
      : `${dumped?.name ?? 'Error'}: ${dumped?.message ?? 'evaluation failed'}`;
  if (/interrupted/i.test(message)) return new Error(`timed out after ${TIME_LIMIT_MS} ms`);
  if (/out of memory/i.test(message)) return new Error('used too much memory');
  return new Error(message);
}

// One WebAssembly instance is shared, because creating one per call is slow. If freeing a runtime
// ever trips an internal assertion (for example after a stack overflow), the instance is dropped
// and the next call starts on a fresh one. Evaluation is synchronous once the module is loaded, so
// two evaluations never interleave on one instance.
let modulePromise: Promise<QuickJSWASMModule> | undefined;
const getModule = () => {
  modulePromise ??= newQuickJSWASMModule();
  return modulePromise;
};

// Evaluates an expression ("order.total * 2") or a function body ("return a + b;") with the
// given values in scope by name and as vars, and returns the JSON-safe result.
export async function evaluateJsExpression(
  expression: string,
  ctx: Record<string, unknown>,
): Promise<unknown> {
  const QuickJS = await getModule();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
  runtime.setMaxStackSize(STACK_LIMIT_BYTES);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + TIME_LIMIT_MS));
  const vm = runtime.newContext();
  try {
    // Values travel as JSON text and are parsed inside the engine.
    const jsonHandle = vm.newString(JSON.stringify(ctx ?? {}) ?? '{}');
    vm.setProp(vm.global, '__ctx_json', jsonHandle);
    jsonHandle.dispose();

    const names = Object.keys(ctx ?? {}).filter((k) => IDENT.test(k) && !RESERVED.has(k));
    const params = [...names, 'vars'].join(', ');
    const args = [...names.map((n) => `__ctx[${JSON.stringify(n)}]`), '__ctx'].join(', ');
    const build = (body: string) =>
      `${PRELUDE}\n'use strict';\nconst __ctx = JSON.parse(__ctx_json);\n` +
      `JSON.stringify((function (${params}) { 'use strict'; ${body}\n}).call(undefined, ${args}));`;
    const run = (body: string) => vm.evalCode(build(body), 'expression.js');

    // Expression form first; if that is not valid syntax, treat the text as a function body.
    let result = run(`return (${expression}\n);`);
    if (result.error) {
      const first = vm.dump(result.error) as { name?: string };
      if (first?.name === 'SyntaxError') {
        result.error.dispose();
        result = run(expression);
      }
    }
    if (result.error) throw toError(vm, result.error);

    const text = vm.dump(result.value) as string | undefined;
    result.value.dispose();
    if (text === undefined || text === null) return undefined;
    if (text.length > MAX_RESULT_CHARS) throw new Error('result is too large');
    return JSON.parse(text);
  } finally {
    // Never let a disposal failure replace the real result or error.
    try {
      vm.dispose();
      runtime.dispose();
    } catch {
      modulePromise = undefined;
    }
  }
}
