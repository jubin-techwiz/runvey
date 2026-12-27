import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import express, { type RequestHandler, Router } from 'express';

// Serves the built SPA. Any GET or HEAD for an HTML page without a file extension gets
// index.html, so deep links survive a reload; missing assets and /api paths never do.

// Segment match, so /apis (a page) is not mistaken for the /api namespace.
function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

// index.html must always be revalidated: after an upgrade a cached copy would point at
// hashed assets that no longer exist. Hashed assets never change, so cache them for good.
const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

export function serveWeb(distDir: string): Router {
  // Read once: deep links are served from memory, with no disk access per request.
  // A missing build is a deployment error, so fail at startup, not on every page.
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(
      `Web app not built: index.html not found in ${distDir}. Run pnpm build, or set SERVE_WEB=false.`,
    );
  }
  const indexHtml = readFileSync(indexPath, 'utf8');
  const router = Router();
  router.use(
    express.static(distDir, {
      index: false,
      setHeaders: (res, filePath) => {
        const inAssets = filePath.includes('/assets/') || filePath.includes('\\assets\\');
        res.setHeader(
          'Cache-Control',
          basename(filePath) === 'index.html' || !inAssets ? NO_CACHE : IMMUTABLE,
        );
      },
    }),
  );
  const fallback: RequestHandler = (req, res, next) => {
    const wantsHtml = req.accepts(['html', 'json']) === 'html';
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (!readOnly || isApiPath(req.path) || extname(req.path) || !wantsHtml) {
      next();
      return;
    }
    res.setHeader('Cache-Control', NO_CACHE);
    res.type('html').send(indexHtml);
  };
  router.use(fallback);
  return router;
}
