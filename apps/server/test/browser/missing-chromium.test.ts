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
});
