import { type ChildProcess, execSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAiAnswers } from './fixtures/ai-fake.ts';
import { startApiServer } from './fixtures/api-server.ts';
import { PORT, type RunState, STATE_DIR } from './state.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

// Starts a fresh Runvey (and the fixture API) for the run, and keeps the setup code from its
// log so the journey can create the owner the way a person would.
export default async function globalSetup() {
  if (!process.env.E2E_SKIP_BUILD) execSync('pnpm build', { cwd: ROOT, stdio: 'inherit' });
  fs.rmSync(STATE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STATE_DIR, { recursive: true });

  const api = await startApiServer();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runvey-e2e-'));
  const server: ChildProcess = spawn('node', ['apps/server/dist/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      SERVE_WEB: 'true',
      PORT: String(PORT),
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'pglite:memory',
      RUNVEY_DATA_DIR: dataDir,
      // A fresh key per run, never written down.
      RUNVEY_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
      // Every AI provider is the scripted fake: no run reaches a real one.
      RUNVEY_AI_FAKE: '1',
      RUNVEY_AI_FAKE_SCRIPT: writeAiAnswers(STATE_DIR),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stop = async () => {
    server.kill('SIGTERM');
    await api.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  };

  let log = '';
  // If Runvey never comes up, stop what was started, or the next run finds port 4100 taken.
  const setupCode = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Runvey did not start:\n${log}`)), 90_000);
    const read = (chunk: Buffer) => {
      log += chunk.toString();
      const code = /Setup code: ([A-Z0-9-]+)/.exec(log)?.[1];
      if (code && /Runvey listening/.test(log)) {
        clearTimeout(timer);
        resolve(code);
      }
    };
    server.stdout?.on('data', read);
    server.stderr?.on('data', read);
    server.on('exit', (status) => reject(new Error(`Runvey exited (${status}):\n${log}`)));
  }).catch(async (err: unknown) => {
    await stop();
    throw err;
  });

  const state: RunState = { setupCode, apiBase: api.url };
  fs.writeFileSync(path.join(STATE_DIR, 'run.json'), JSON.stringify(state));

  return stop;
}
