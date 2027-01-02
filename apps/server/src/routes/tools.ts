import { PdfRequest, RewriteRequest, type RewriteResponse } from '@runvey/contracts';
import { type NextFunction, type Request, type Response, Router } from 'express';
import { untrusted } from '../ai/delimit.ts';
import { toHttpError, type WarnLogger } from '../ai/errors.ts';
import { CONTENT_REWRITE_SYSTEM } from '../ai/prompts/content-rewrite.ts';
import type { AiRunner } from '../ai/run-ai.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import { BrowserUnavailable } from '../browser/browser-pool.ts';
import type { RunSessions } from '../browser/run-sessions.ts';
import { requireWorkspace } from '../context/request-context.ts';
import { HttpError, rateLimited, unavailable } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import { PdfFailed, renderPdf } from '../tools/pdf.ts';
import type { RateWindow } from '../util/rate-window.ts';

export const PDF_NO_BROWSER =
  "PDF export needs the browser that Runvey runs tests with, and it isn't installed on this server.";
const PDF_BROWSER_DOWN = "The browser that makes PDFs isn't available right now. Try again soon.";
const FILE_CHARS = 100;

// The answer without a code fence around it, if the model added one.
export function unfence(text: string): string {
  const t = text.trim();
  const m = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(t);
  return (m ? (m[1] ?? '') : t).trim();
}

// A file name from the document's title: letters, digits, spaces, dots, dashes and underscores.
function fileName(title: string): { ascii: string; unicode: string } {
  const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, FILE_CHARS).trim();
  const unicode = tidy(title.replace(/[^\p{L}\p{N} ._-]/gu, ' ')) || 'document';
  const ascii = tidy(unicode.replace(/[^A-Za-z0-9 ._-]/g, ' ')) || 'document';
  return { ascii, unicode };
}

// The two tools that need the server: Content Rewriter (the workspace's AI provider) and
// Document Converter's PDF (the image's Chromium, with scripts and the network off).
export function toolsRouter(deps: {
  runner: AiRunner;
  sessions: RunSessions;
  // PDFs per user: 10 a minute.
  pdfLimiter: RateWindow;
  logger?: WarnLogger | undefined;
}): Router {
  const router = Router();

  router.post('/ai/tools/rewrite', async (req, res) => {
    const body = parseBody(RewriteRequest, req.body);
    const ctx = requireWorkspace();
    const result = await deps.runner.run({
      workspaceId: ctx.workspaceId,
      userId: ctx.userId ?? null,
      feature: 'content-rewrite',
      system: CONTENT_REWRITE_SYSTEM,
      context: `${untrusted('text', body.text)}\n\nTone: ${body.tone}\nLength: ${body.targetLength}`,
    });
    const out: RewriteResponse = { text: unfence(String(result.value)) };
    res.json(out);
  });

  router.post('/tools/pdf', async (req, res) => {
    const userId = requireSignedIn(res).user.id;
    const wait = deps.pdfLimiter.hit(userId);
    if (wait !== null) throw rateLimited(`Too many PDFs. Try again in ${wait} seconds.`);
    const body = parseBody(PdfRequest, req.body);
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    let pdf: Buffer;
    try {
      pdf = await renderPdf(deps.sessions, body, controller.signal);
    } catch (err) {
      if (err instanceof BrowserUnavailable)
        throw unavailable(err.notInstalled ? PDF_NO_BROWSER : PDF_BROWSER_DOWN);
      if (err instanceof PdfFailed) throw new HttpError(422, 'VALIDATION_FAILED', err.message);
      throw err;
    }
    const name = fileName(body.title);
    const star =
      name.unicode !== name.ascii
        ? `; filename*=UTF-8''${encodeURIComponent(name.unicode)}.pdf`
        : '';
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${name.ascii}.pdf"${star}`,
      'Cache-Control': 'no-store',
    });
    res.send(pdf);
  });

  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    next(toHttpError(err, { logger: deps.logger }));
  });
  return router;
}
