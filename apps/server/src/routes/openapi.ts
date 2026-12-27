import { buildOpenApiDocument } from '@runvey/contracts';
import { Router } from 'express';

export function openApiRouter(opts: { version: string }): Router {
  const router = Router();
  const document = buildOpenApiDocument({ version: opts.version });
  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  return router;
}
