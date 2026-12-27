import { extname, join } from 'node:path';
import express, { type RequestHandler, Router } from 'express';

// Serves the built SPA. Any GET for an HTML page without a file extension gets index.html, so
// deep links survive a reload; missing assets and /api paths never do.
export function serveWeb(distDir: string): Router {
  const router = Router();
  router.use(express.static(distDir, { index: false, maxAge: '1h' }));
  const fallback: RequestHandler = (req, res, next) => {
    const wantsHtml = req.accepts(['html', 'json']) === 'html';
    if (req.method !== 'GET' || req.path.startsWith('/api') || extname(req.path) || !wantsHtml) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(join(distDir, 'index.html'));
  };
  router.use(fallback);
  return router;
}
