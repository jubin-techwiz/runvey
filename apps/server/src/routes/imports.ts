import { DiscoverRequest, ImportRequest, type OkResponse } from '@runvey/contracts';
import { type Request, type RequestHandler, Router } from 'express';
import multer from 'multer';
import type { AuditSink } from '../auth/audit.ts';
import type { Db } from '../db/client.ts';
import { badRequest } from '../errors.ts';
import { MAX_SPEC_BYTES } from '../imports/spec-discovery.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import { ResponseTooLargeError } from '../security/guarded-http.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { ImportService } from '../services/import-service.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

// One file, in memory, at most the size of a definition.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SPEC_BYTES, files: 1, fields: 5, parts: 6 },
}).single('file');

const receiveFile: RequestHandler = (req, res, next) => {
  upload(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      next(
        err.code === 'LIMIT_FILE_SIZE'
          ? new ResponseTooLargeError(MAX_SPEC_BYTES)
          : badRequest('Send one file in the "file" field.'),
      );
      return;
    }
    next(err);
  });
};

// Importing definitions and the sources they became, in the request's workspace.
export function importsRouter(deps: {
  db: Db;
  keyring: Keyring;
  guard: NetGuard;
  audit: AuditSink;
}): Router {
  const service = new ImportService(deps);
  const router = Router();

  router.post('/imports/discover', async (req, res) => {
    res.json(await service.discover(parseBody(DiscoverRequest, req.body).url));
  });

  router.post('/imports', async (req, res) => {
    const input = parseBody(ImportRequest, req.body);
    const result =
      'url' in input
        ? await service.importFromUrl(input.url)
        : await service.importContent(input.content, 'paste');
    res.status(201).json(result);
  });

  router.post('/imports/upload', receiveFile, async (req, res) => {
    const file = req.file;
    if (!file) throw badRequest('Send one file in the "file" field.');
    const name = file.originalname.slice(0, 200);
    res.status(201).json(await service.importContent(file.buffer.toString('utf8'), 'file', name));
  });

  router.get('/sources', async (_req, res) => {
    res.json(await service.list());
  });

  router.delete('/sources/:id', async (req, res) => {
    await service.delete(idOf(req));
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  return router;
}
