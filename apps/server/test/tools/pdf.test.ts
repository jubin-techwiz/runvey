import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { RunSessions } from '../../src/browser/run-sessions.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { PDF_TIMEOUT, renderPdf } from '../../src/tools/pdf.ts';

// These tests launch a real headless Chromium (installed by `playwright install chromium`).
const hasChromium = fs.existsSync(chromium.executablePath());
if (!hasChromium) console.warn('Skipping the PDF tests: Chromium is not installed.');

const quiet = { info() {}, warn() {}, error() {} };
let pool: BrowserPool;
beforeAll(() => {
  pool = new BrowserPool({
    guard: createNetGuard({
      blockPrivateNetworks: false,
      allowedPrivateHosts: [],
      maxResponseBytes: 10 * 1024 * 1024,
    }),
    sandbox: 'auto',
    logger: quiet,
  });
});
afterAll(() => pool.close());

const doc = (html: string) => ({ html, title: 'Notes', paper: 'a4' as const });
const live = () => new AbortController().signal;

describe.skipIf(!hasChromium)('renderPdf', () => {
  it('returns a PDF', async () => {
    const sessions = new RunSessions(pool, { max: 1 });
    const pdf = await renderPdf(sessions, doc('<h1>Hello</h1><p>World</p>'), live());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(sessions.active).toBe(0);
  }, 30_000);

  it('a page that asks for remote resources makes no request', async () => {
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits++;
      res.end('x');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const html = `<!doctype html><html><head>
        <meta http-equiv="refresh" content="0; url=${base}/refresh">
        <META HTTP-EQUIV=Refresh CONTENT="0;URL=${base}/refresh2">
        <link rel="stylesheet" href="${base}/style.css">
        <link rel="prefetch" href="${base}/prefetch">
        <link rel="prerender" href="${base}/prerender">
        <link rel="preconnect" href="${base}">
        <link rel="dns-prefetch" href="${base}">
        <script type="speculationrules">{"prefetch":[{"source":"list","urls":["${base}/spec-prefetch"]}],"prerender":[{"source":"list","urls":["${base}/spec-prerender"]}]}</script>
        <style>@import url("${base}/import.css");</style>
        <script src="${base}/script.js"></script>
        <script>fetch("${base}/fetch")</script>
      </head><body>
        <img src="${base}/img.png">
        <iframe src="${base}/frame"></iframe>
        <p>Text</p>
      </body></html>`;
      const sessions = new RunSessions(pool, { max: 1 });
      const pdf = await renderPdf(sessions, doc(html), live());
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      await new Promise((ok) => setTimeout(ok, 300));
      expect(hits).toBe(0);
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  }, 30_000);

  it("scripts don't run", async () => {
    const sessions = new RunSessions(pool, { max: 1 });
    let body = '';
    let paragraphs = 0;
    await renderPdf(
      sessions,
      doc("<p>Before</p><script>document.body.textContent = 'RAN'</script>"),
      live(),
      {
        inspect: async (page) => {
          // innerText, not textContent: the script's own source is text inside <body>.
          body = await page.locator('body').innerText();
          paragraphs = await page.locator('p').count();
        },
      },
    );
    expect(body).toContain('Before');
    expect(body).not.toContain('RAN');
    expect(paragraphs).toBe(1);
  }, 30_000);

  it('it waits for a browser slot and releases it', async () => {
    const sessions = new RunSessions(pool, { max: 1 });
    await sessions.acquire('run-1', live());
    let finished = false;
    const pending = renderPdf(sessions, doc('<p>Queued</p>'), live()).then((pdf) => {
      finished = true;
      return pdf;
    });
    await new Promise((ok) => setTimeout(ok, 200));
    expect(finished).toBe(false);
    await sessions.release('run-1');
    expect((await pending).subarray(0, 5).toString()).toBe('%PDF-');
    expect(sessions.active).toBe(0);
  }, 30_000);

  it('timeout releases the slot', async () => {
    const sessions = new RunSessions(pool, { max: 1 });
    await expect(
      renderPdf(sessions, doc('<p>Slow</p>'), live(), {
        timeoutMs: 300,
        inspect: () => new Promise(() => {}),
      }),
    ).rejects.toThrow(PDF_TIMEOUT);
    expect(sessions.active).toBe(0);
  }, 30_000);
});
