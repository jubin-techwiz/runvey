import {
  ApiQuery,
  ReimportApplyRequest,
  ReimportPreviewRequest,
  UpdateApiRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import { z } from 'zod';
import type { AuditSink } from '../auth/audit.ts';
import type { Db } from '../db/client.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { CatalogService } from '../services/catalog-service.ts';
import { PreviewStore, ReimportService } from '../services/reimport-service.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');
const TagQuery = z.object({ sourceId: z.string().max(64).optional() });

// The endpoint catalog of the request's workspace, and re-importing a source into it.
export function catalogRouter(deps: {
  db: Db;
  keyring: Keyring;
  guard: NetGuard;
  audit: AuditSink;
}): Router {
  const catalog = new CatalogService(deps.db);
  const reimports = new ReimportService({ ...deps, previews: new PreviewStore() });
  const router = Router();

  router.get('/apis', async (req, res) => {
    res.json(await catalog.list(parseBody(ApiQuery, req.query)));
  });

  // Before /apis/:id, which would otherwise take "tags" as an id.
  router.get('/apis/tags', async (req, res) => {
    res.json(await catalog.tags(parseBody(TagQuery, req.query).sourceId));
  });

  router.get('/apis/:id', async (req, res) => {
    res.json(await catalog.get(idOf(req)));
  });

  router.patch('/apis/:id', async (req, res) => {
    res.json(await catalog.update(idOf(req), parseBody(UpdateApiRequest, req.body)));
  });

  router.post('/sources/:id/reimport/preview', async (req, res) => {
    res.json(await reimports.preview(idOf(req), parseBody(ReimportPreviewRequest, req.body)));
  });

  router.post('/sources/:id/reimport/apply', async (req, res) => {
    res.json(await reimports.apply(idOf(req), parseBody(ReimportApplyRequest, req.body)));
  });

  return router;
}
