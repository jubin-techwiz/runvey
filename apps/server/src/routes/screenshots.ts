import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import type { ScreenshotStore } from '../browser/screenshot-store.ts';
import { notFound } from '../errors.ts';

// A run's screenshots, by number. A run outside this workspace, or a number it doesn't have,
// answers 404 like any other missing thing.
export function screenshotsRouter(deps: { screenshots: ScreenshotStore }): Router {
  const router = Router();
  router.get('/runs/:id/screenshots/:n', async (req, res) => {
    const raw = String(req.params.n);
    const n = /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : 0;
    const image = n ? await deps.screenshots.get(String(req.params.id), n) : undefined;
    if (!image) throw notFound('No such screenshot.');
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      // Screenshot n of a run never changes.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(image, res);
  });
  return router;
}
