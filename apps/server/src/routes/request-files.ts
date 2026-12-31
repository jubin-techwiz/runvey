import { UploadRequestFileQuery } from '@runvey/contracts';
import express, { type RequestHandler, Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import { HttpError } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import { type RequestFileService, tooLargeMessage } from '../services/request-file-service.ts';

// Uploading the files API requests send. The body is the file itself, whatever its type: a JSON
// file is stored, not parsed (app.ts keeps the JSON parser off this path).
export function requestFilesRouter(deps: { files: RequestFileService }): Router {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: deps.files.maxBytes });
  // The body parser, with its size error worded for a file.
  const readFile: RequestHandler = (req, res, next) =>
    raw(req, res, (err?: unknown) => {
      const type = (err as { type?: unknown } | undefined)?.type;
      next(
        type === 'entity.too.large'
          ? new HttpError(413, 'PAYLOAD_TOO_LARGE', tooLargeMessage(deps.files.maxBytes))
          : err,
      );
    });

  router.post('/request-files', readFile, async (req, res) => {
    const { filename } = parseBody(UploadRequestFileQuery, req.query);
    // express.raw gives a Buffer, or nothing for an empty body. Array.isArray is redundant at run
    // time but is the check static analysis recognises against type confusion.
    const body: unknown = req.body;
    const data = Buffer.isBuffer(body) && !Array.isArray(body) ? body : Buffer.alloc(0);
    const file = await deps.files.upload({
      filename,
      contentType: req.headers['content-type'],
      data,
      userId: requireSignedIn(res).user.id,
    });
    res.status(201).json(file);
  });

  router.get('/request-files/:id', async (req, res) => {
    res.json(await deps.files.get(String(req.params.id)));
  });
  return router;
}
