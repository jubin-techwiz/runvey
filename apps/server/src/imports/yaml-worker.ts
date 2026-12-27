// Parses one YAML text off the main thread (see yaml-parse.ts). Kept free of project imports so
// Node runs it as is, from src (type stripping) or dist.
import { parentPort, workerData } from 'node:worker_threads';
import { parse } from 'yaml';

const { text, maxAliasCount } = workerData as { text: string; maxAliasCount: number };
try {
  parentPort?.postMessage({ ok: true, doc: parse(text, { maxAliasCount, prettyErrors: false }) });
} catch (err) {
  parentPort?.postMessage({ ok: false, message: err instanceof Error ? err.message : String(err) });
}
