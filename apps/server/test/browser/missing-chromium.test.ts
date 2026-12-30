import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// Playwright reads PLAYWRIGHT_BROWSERS_PATH when it loads, so this file sets it before the pool
// loads Playwright (each test file runs in its own process).
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'runvey-no-browsers-'));
process.env.PLAYWRIGHT_BROWSERS_PATH = empty;
afterAll(() => fs.rmSync(empty, { recursive: true, force: true }));

describe('chromium', () => {
  it('a missing Chromium is reported, not crashed', async () => {
    const { BrowserPool, BrowserUnavailable } = await import('../../src/browser/browser-pool.ts');
    const { createNetGuard } = await import('../../src/security/net-guard.ts');
    const warnings: string[] = [];
    const note = (_o: object, msg = '') => warnings.push(msg);
    const pool = new BrowserPool({
      guard: createNetGuard({
        blockPrivateNetworks: false,
        allowedPrivateHosts: [],
        maxResponseBytes: 1024,
      }),
      sandbox: 'auto',
      logger: { info: note, warn: note, error: note },
    });
    expect(await pool.refresh()).toBe('not-installed');
    expect(pool.status()).toBe('not-installed');
    await expect(pool.browser()).rejects.toBeInstanceOf(BrowserUnavailable);
    await expect(pool.browser()).rejects.toThrow(
      "Browser steps need Chromium, which isn't installed here. See docs/deployment/docker.md.",
    );
    await pool.close();
  });

  it('a browser step without Chromium is an error that says why', async () => {
    const { BrowserPool, CHROMIUM_MISSING } = await import('../../src/browser/browser-pool.ts');
    const { RunSessions } = await import('../../src/browser/run-sessions.ts');
    const { executeBrowserStep } = await import('../../src/browser/browser-step.ts');
    const { discardScreenshots } = await import('../../src/browser/screenshot-sink.ts');
    const { KnownSecrets } = await import('../../src/security/known-secrets.ts');
    const { createNetGuard } = await import('../../src/security/net-guard.ts');
    const { BrowserOperation } = await import('@runvey/contracts');
    const quiet = { info() {}, warn() {}, error() {} };
    const pool = new BrowserPool({
      guard: createNetGuard({
        blockPrivateNetworks: false,
        allowedPrivateHosts: [],
        maxResponseBytes: 1024,
      }),
      sandbox: 'auto',
      logger: quiet,
    });
    const sessions = new RunSessions(pool, { max: 1 });
    const out = await executeBrowserStep(
      { sessions, screenshots: discardScreenshots, timeoutMs: 1000 },
      {
        runId: 'r1',
        workspaceId: 'w1',
        signal: new AbortController().signal,
        op: BrowserOperation.parse({ actions: [{ type: 'navigate', url: 'https://example.com' }] }),
        secrets: { markers: new Map(), credentialHosts: undefined },
        known: new KnownSecrets(),
      },
    );
    expect(out).toMatchObject({ status: 'error', error: CHROMIUM_MISSING, result: null });
    // The slot it waited for is free again.
    expect(sessions.active).toBe(0);
    await pool.close();
  });
});
