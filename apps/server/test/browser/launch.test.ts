import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BrowserLogger, BrowserPool } from '../../src/browser/browser-pool.ts';
import { isSandboxed, launchChromium } from '../../src/browser/launch-chromium.ts';
import { RunSessions } from '../../src/browser/run-sessions.ts';
import { startEgressProxy } from '../../src/security/egress-proxy.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { METADATA, startWebApp, type WebApp } from '../fixtures/web-app.ts';

// These tests launch a real headless Chromium (installed by `playwright install chromium`).

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});

type Logged = { level: string; obj: Record<string, unknown>; msg: string };
const capture = () => {
  const lines: Logged[] = [];
  const at =
    (level: string) =>
    (obj: object, msg = '') =>
      lines.push({ level, obj: obj as Record<string, unknown>, msg });
  const logger: BrowserLogger = { info: at('info'), warn: at('warn'), error: at('error') };
  return { lines, logger };
};

let app: WebApp;
beforeAll(async () => {
  app = await startWebApp();
});
afterAll(() => app.close());

describe('chromium', () => {
  it('a browser launches with its sandbox on when it can', async () => {
    const proxy = await startEgressProxy({ guard, strict: false, label: 'test' });
    let sandboxWorks = true;
    try {
      const strict = await launchChromium({
        proxyUrl: proxy.url,
        sandbox: 'on',
        logger: capture().logger,
      });
      expect(isSandboxed(strict)).toBe(true);
      await strict.close();
    } catch {
      sandboxWorks = false;
    }
    const { lines, logger } = capture();
    const pool = new BrowserPool({ guard, sandbox: 'auto', logger });
    try {
      const browser = await pool.browser();
      expect(isSandboxed(browser)).toBe(sandboxWorks);
      // Without the sandbox, auto says so loudly.
      expect(lines.some((l) => l.level === 'warn' && /sandbox/i.test(l.msg))).toBe(!sandboxWorks);
      expect(pool.status()).toBe('ready');
      const off = await launchChromium({ proxyUrl: proxy.url, sandbox: 'off', logger });
      expect(isSandboxed(off)).toBe(false);
      await off.close();
    } finally {
      await pool.close();
      await proxy.close();
    }
  });

  it('every browser connection goes through the egress proxy', async () => {
    const { lines, logger } = capture();
    const pool = new BrowserPool({ guard, sandbox: 'auto', logger });
    const sessions = new RunSessions(pool, { max: 2 });
    try {
      const { activePage: page } = await sessions.acquire('r1', new AbortController().signal);
      const refusals = () =>
        lines.filter((l) => l.msg === 'Browser request refused').map((l) => String(l.obj.target));

      // The fixture itself (loopback, allowed by the policy) is reached through the proxy too.
      const home = await page.goto(`${app.url}/`);
      expect(home?.status()).toBe(200);

      // A navigation straight to the address.
      const direct = await page.goto(`http://${METADATA}/`);
      expect(direct?.status()).toBe(403);
      expect(direct?.headers()['x-runvey-egress']).toBe('blocked');

      // A redirect hop to it.
      const hop = await page.goto(`${app.url}/redirect-metadata`);
      expect(hop?.status()).toBe(403);
      expect(hop?.headers()['x-runvey-egress']).toBe('blocked');

      // fetch() from a page.
      await page.goto(`${app.url}/fetch-metadata`);
      expect(
        await page.evaluate(() => (globalThis as unknown as { result: Promise<string> }).result),
      ).toBe('error');

      // A WebSocket from a page.
      await page.goto(`${app.url}/ws-metadata`);
      expect(
        await page.evaluate(() => (globalThis as unknown as { result: Promise<string> }).result),
      ).not.toBe('open');

      const refused = refusals();
      expect(refused.filter((t) => t.includes(METADATA)).length).toBeGreaterThanOrEqual(4);
      expect(refused.some((t) => t.includes(`${METADATA}:80`))).toBe(true); // the WebSocket tunnel
      // Nothing reached the fixture on the metadata's behalf.
      expect(app.hits.some((h) => h.includes(METADATA))).toBe(false);

      // Non-web schemes never load.
      await expect(page.goto('file:///etc/hosts')).rejects.toThrow();
    } finally {
      await sessions.release('r1');
      await pool.close();
    }
  });

  it('contexts close with their run', async () => {
    const pool = new BrowserPool({ guard, sandbox: 'auto', logger: capture().logger });
    const sessions = new RunSessions(pool, { max: 2 });
    try {
      const run = await sessions.acquire('r1', new AbortController().signal);
      expect(await sessions.acquire('r1', new AbortController().signal)).toBe(run);
      expect(run.activePage.viewportSize()).toEqual({ width: 1280, height: 800 });
      const popup = await run.context.newPage();
      expect(sessions.active).toBe(1);
      await sessions.release('r1');
      expect(run.activePage.isClosed()).toBe(true);
      expect(popup.isClosed()).toBe(true);
      expect(sessions.active).toBe(0);
      // Releasing twice, or a run that never had a browser, is fine.
      await sessions.release('r1');
      await sessions.release('never');
    } finally {
      await pool.close();
    }
  });

  it('a second release waits for the first to finish closing', async () => {
    // Cancel releases the context, then the run releases it again on its way to finished: the
    // run must not read as finished while its browser is still closing.
    const pool = new BrowserPool({ guard, sandbox: 'auto', logger: capture().logger });
    const sessions = new RunSessions(pool, { max: 2 });
    try {
      const run = await sessions.acquire('r1', new AbortController().signal);
      const first = sessions.release('r1');
      await sessions.release('r1');
      expect(run.activePage.isClosed()).toBe(true);
      expect(sessions.active).toBe(0);
      await first;
    } finally {
      await pool.close();
    }
  });

  it('contexts beyond the limit wait', async () => {
    const pool = new BrowserPool({ guard, sandbox: 'auto', logger: capture().logger });
    const sessions = new RunSessions(pool, { max: 1 });
    try {
      await sessions.acquire('r1', new AbortController().signal);
      let second = false;
      const waiting = sessions.acquire('r2', new AbortController().signal).then((r) => {
        second = true;
        return r;
      });
      // A cancelled run stops waiting.
      const cancel = new AbortController();
      const third = sessions.acquire('r3', cancel.signal);
      cancel.abort();
      await expect(third).rejects.toThrow(/cancel/i);
      await new Promise((r) => setTimeout(r, 300));
      expect(second).toBe(false);
      expect(sessions.active).toBe(1);
      await sessions.release('r1');
      await waiting;
      expect(second).toBe(true);
      expect(sessions.active).toBe(1);
      await sessions.release('r2');
      expect(sessions.active).toBe(0);
    } finally {
      await pool.close();
    }
  });
});
