import type { ErrorEnvelope } from '@runvey/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError } from '../errors.ts';

export const apiNotFound: RequestHandler = (req, res) => {
  const body: ErrorEnvelope = {
    error: { code: 'NOT_FOUND', message: `No API route ${req.method} ${req.originalUrl}` },
  };
  res.status(404).json(body);
};

// Errors raised by Express's body parser carry a type and a status.
function bodyParserError(err: unknown): { type: string; status: number } | undefined {
  if (typeof err !== 'object' || err === null || !('type' in err) || !('status' in err)) return;
  const { type, status } = err;
  return typeof type === 'string' && typeof status === 'number' ? { type, status } : undefined;
}

function toEnvelope(err: unknown): { status: number; body: ErrorEnvelope } | undefined {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: { code: err.code, message: err.message } } };
  }
  const parser = bodyParserError(err);
  if (parser?.type === 'entity.parse.failed') {
    return {
      status: 400,
      body: { error: { code: 'VALIDATION_FAILED', message: 'Request body is not valid JSON' } },
    };
  }
  if (parser?.type === 'entity.too.large') {
    return {
      status: 413,
      body: { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } },
    };
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // Too late to send an error body: let Express close the connection.
  if (res.headersSent) {
    next(err);
    return;
  }
  const known = toEnvelope(err);
  if (known) {
    if (known.status >= 500) req.log?.error({ err }, 'request failed');
    res.status(known.status).json(known.body);
    return;
  }
  req.log?.error({ err }, 'unhandled error');
  const body: ErrorEnvelope = { error: { code: 'INTERNAL', message: 'Something went wrong' } };
  res.status(500).json(body);
};
