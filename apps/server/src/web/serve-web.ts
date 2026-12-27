import { basename, extname } from 'node:path';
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
    // `root` keeps send's dotfile rule to the request path, not the install folder.
    res.sendFile('index.html', { root: distDir });
  };
  router.use(fallback);
  return router;
}
