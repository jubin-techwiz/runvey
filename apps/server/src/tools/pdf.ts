import type { PdfRequest } from '@runvey/contracts';
import type { Page } from 'playwright-core';
import type { RunSessions } from '../browser/run-sessions.ts';

export const PDF_TIMEOUT_MS = 15_000;
export const PDF_TIMEOUT = 'The PDF took too long to make.';
export const PDF_FAILED = "This document couldn't be made into a PDF.";
const MARGIN = '16mm';
// Tags that make the page fetch, removed before rendering:
// - a meta refresh would navigate the page to a request that is refused, leaving an error page
//   that can't be printed;
// - Chromium fetches <link rel=prefetch/prerender> outside request interception. The browser's
//   sanitiser already drops <link>; the server drops it too, and the context's proxy goes nowhere
//   (see ContextOptions.noNetwork), so either layer alone stops those loads.
// Each tag is found with one linear pattern and then tested; a single pattern for "a meta tag
// with http-equiv=refresh" is quadratic on a long run of spaces.
const META_OR_LINK = /<(meta|link)\b[^>]*>/gi;
const REFRESH = /\bhttp-equiv\s*=\s*(?:["']\s*)?refresh\b/i;

export function stripFetchingTags(html: string): string {
  return html.replace(META_OR_LINK, (tag, name: string) =>
    name.toLowerCase() === 'link' || REFRESH.test(tag) ? '' : tag,
  );
}

// A document that can't be printed (or takes too long): the person's content, not the server.
export class PdfFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfFailed';
  }
}

// The Document Converter's PDF: the HTML the browser already made (sanitised there) printed by the
// image's Chromium, with JavaScript off, every request refused and no route out, so a document can't run code or
// reach the network. It takes a browser slot like a run, and gives it back however it ends.
export async function renderPdf(
  sessions: RunSessions,
  req: PdfRequest,
  signal: AbortSignal,
  opts: { timeoutMs?: number; inspect?: (page: Page) => Promise<void> } = {},
): Promise<Buffer> {
  const id = `pdf:${crypto.randomUUID()}`;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? PDF_TIMEOUT_MS);
  const aborted = new Promise<never>((_ok, fail) => {
    const reject = () => fail(timedOut ? new PdfFailed(PDF_TIMEOUT) : new Error('Cancelled.'));
    if (controller.signal.aborted) reject();
    controller.signal.addEventListener('abort', reject, { once: true });
  });
  aborted.catch(() => {});
  try {
    const render = async () => {
      const { context, activePage: page } = await sessions.acquire(id, controller.signal, {
        javaScriptEnabled: false,
        noNetwork: true,
      });
      await context.route('**/*', (route) => route.abort('blockedbyclient'));
      const html = stripFetchingTags(req.html);
      await page.setContent(html, { waitUntil: 'load' });
      if (opts.inspect) await opts.inspect(page);
      try {
        return await page.pdf({
          format: req.paper === 'letter' ? 'Letter' : 'A4',
          printBackground: true,
          margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
        });
      } catch {
        throw new PdfFailed(PDF_FAILED);
      }
    };
    return await Promise.race([render(), aborted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    await sessions.release(id);
  }
}
