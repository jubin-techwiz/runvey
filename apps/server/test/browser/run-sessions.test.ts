import type { Browser } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserPool } from '../../src/browser/browser-pool.ts';
import { RunSessions } from '../../src/browser/run-sessions.ts';

describe('RunSessions', () => {
  it("a context whose first page can't open is closed", async () => {
    const close = vi.fn(async () => {});
    const context = {
      route: async () => {},
      on: () => {},
      newPage: async () => {
        throw new Error('Target page, context or browser has been closed');
      },
      close,
    };
    const browser = { newContext: async () => context } as unknown as Browser;
    const pool = { browser: async () => browser } as unknown as BrowserPool;
    const sessions = new RunSessions(pool, { max: 1 });

    await expect(sessions.acquire('run-1', new AbortController().signal)).rejects.toThrow(
      'has been closed',
    );
    expect(close).toHaveBeenCalledTimes(1);
    // The slot it held is free again.
    expect(sessions.active).toBe(0);
  });
});
