import type { ErrorEnvelope } from '@runvey/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';

export const apiNotFound: RequestHandler = (req, res) => {
  const body: ErrorEnvelope = {
    error: { code: 'NOT_FOUND', message: `No API route ${req.method} ${req.originalUrl}` },
  };
  res.status(404).json(body);
};

function isBodyParseError(err: unknown): boolean {
  return (
    typeof err === 'object' && err !== null && 'type' in err && err.type === 'entity.parse.failed'
  );
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (isBodyParseError(err)) {
    const body: ErrorEnvelope = {
      error: { code: 'VALIDATION_FAILED', message: 'Request body is not valid JSON' },
    };
    res.status(400).json(body);
    return;
  }
  req.log?.error({ err }, 'unhandled error');
  const body: ErrorEnvelope = { error: { code: 'INTERNAL', message: 'Something went wrong' } };
  res.status(500).json(body);
};
