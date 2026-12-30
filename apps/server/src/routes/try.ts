import { TryRequest } from '@runvey/contracts';
import { Router } from 'express';
import type { AuditSink } from '../auth/audit.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import type { RequestFileReader } from '../execution/multipart.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { EnvironmentService } from '../services/environment-service.ts';
import { TryService } from '../services/try-service.ts';

// Sending one request from the playground, in the request's workspace.
export function tryRouter(deps: {
  db: Db;
  keyring: Keyring;
  guard: NetGuard;
  audit: AuditSink;
  files?: RequestFileReader;
}): Router {
  const service = new TryService({
    ...deps,
    environments: new EnvironmentService(deps.db, deps.keyring, deps.audit),
  });
  const router = Router();

  router.post('/try', async (req, res) => {
    res.json(await service.send(requireSignedIn(res).user.id, parseBody(TryRequest, req.body)));
  });

  return router;
}
