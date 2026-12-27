import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parse } from 'yaml';

// Reading YAML takes time that grows faster than its size (about 2 s for 2 MB, 23 s for 8 MB),
// and Runvey serves everyone from one thread. So a large YAML is read in a worker thread, with a
// deadline and a memory cap, and at most MAX_PARALLEL at once; the server keeps answering.

// Below this a YAML text is read in place: it takes a fraction of a second, and a worker costs more.
export const YAML_INLINE_CHARS = 256 * 1024;
const DEADLINE_MS = 20_000;
const MAX_PARALLEL = 2;

export class YamlTooSlowError extends Error {}

const WORKER = new URL(`./yaml-worker${extname(fileURLToPath(import.meta.url))}`, import.meta.url);

let running = 0;
const waiting: Array<() => void> = [];
const acquire = async () => {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
};
const release = () => {
  running--;
  waiting.shift()?.();
};

export type YamlOptions = { maxAliasCount: number; deadlineMs?: number; inlineChars?: number };

// The parsed document. Throws the parser's error, or YamlTooSlowError past the deadline or memory cap.
export async function parseYamlText(text: string, opts: YamlOptions): Promise<unknown> {
  const { maxAliasCount } = opts;
  if (text.length <= (opts.inlineChars ?? YAML_INLINE_CHARS)) {
    return parse(text, { maxAliasCount, prettyErrors: false });
  }
  await acquire();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const worker = new Worker(WORKER, {
        workerData: { text, maxAliasCount },
        resourceLimits: { maxOldGenerationSizeMb: 1024 },
      });
      const timer = setTimeout(() => {
        reject(new YamlTooSlowError());
        void worker.terminate();
      }, opts.deadlineMs ?? DEADLINE_MS);
      worker.once('message', (m: { ok: true; doc: unknown } | { ok: false; message: string }) => {
        clearTimeout(timer);
        if (m.ok) resolve(m.doc);
        else reject(new Error(m.message));
        void worker.terminate();
      });
      worker.once('error', (err: Error & { code?: string }) => {
        clearTimeout(timer);
        reject(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new YamlTooSlowError() : err);
      });
      // A settled promise ignores this; it covers a worker that stops without a word.
      worker.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`The YAML reader stopped (${code}).`));
      });
    });
  } finally {
    release();
  }
}
