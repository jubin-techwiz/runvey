import http from 'node:http';
import https from 'node:https';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { HttpError } from '../errors.ts';
import type { NetGuard } from './net-guard.ts';
import { isBenignHeaderName } from './secret-fields.ts';

// The one HTTP client for addresses that come from users. Every hop goes through the net guard:
// the URL is checked before the request (IP literals) and the resolved address at connect time
// (the guarded agents), so a redirect to a metadata address is refused like a direct request.
//
// Redirects are followed here, not by a library, so each hop is checked. When a redirect leaves the
// origin only harmless headers (Accept, Content-Type…) go along: browsers and curl drop Authorization
// and Cookie, but a credential can sit in any header (X-Api-Key), so here the default is to drop. The size cap counts bytes
// after decompression, so a small gzip body can't expand past it. One deadline covers the whole
// exchange, redirects included.

export class ResponseTooLargeError extends HttpError {
  constructor(maxBytes: number) {
    super(413, 'PAYLOAD_TOO_LARGE', `The response is larger than ${formatBytes(maxBytes)}.`);
    this.name = 'ResponseTooLargeError';
  }
}

export class FetchFailedError extends HttpError {
  constructor(message: string) {
    super(400, 'FETCH_FAILED', message);
    this.name = 'FetchFailedError';
  }
}

// The caller's signal aborted the request (a cancelled run), as opposed to a timeout.
export class RequestCancelledError extends FetchFailedError {
  constructor() {
    super('Cancelled');
    this.name = 'RequestCancelledError';
  }
}

export type GuardedRequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes: number;
  // error: throw ResponseTooLargeError. truncate: keep the first maxBytes and say so.
  overflow: 'error' | 'truncate';
  maxRedirects?: number;
  insecureTls?: boolean;
  // Called for each redirect hop with the URL it goes to.
  onRedirect?: (to: string) => void;
  // Aborts the request and its body read: RequestCancelledError.
  signal?: AbortSignal;
};

export type GuardedResponse = {
  status: number;
  statusMessage: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  truncated: boolean;
  finalUrl: string;
};

const BODY_HEADERS = new Set(['content-type', 'content-length', 'transfer-encoding']);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

const without = (headers: Record<string, string>, drop: Set<string>) =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => !drop.has(k.toLowerCase())));

// What may follow a redirect to another origin.
const harmlessOnly = (headers: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(headers).filter(
      ([k]) => isBenignHeaderName(k) || k.toLowerCase() === 'content-length',
    ),
  );

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 100) / 10;
  return s === 1 ? '1 second' : `${s} seconds`;
}

const hasHeader = (headers: Record<string, string>, name: string) =>
  Object.keys(headers).some((k) => k.toLowerCase() === name);

function describeNetworkError(err: unknown, url: URL, timeoutMs: number): HttpError {
  if (err instanceof HttpError) return err;
  const e = err as NodeJS.ErrnoException;
  if (e?.name === 'AbortError') {
    return new FetchFailedError(`${url.host} didn't answer within ${formatDuration(timeoutMs)}.`);
  }
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return new FetchFailedError(`Can't find the host ${url.hostname}.`);
    case 'ECONNREFUSED':
      return new FetchFailedError(`${url.host} refused the connection.`);
    case 'ECONNRESET':
      return new FetchFailedError(`${url.host} closed the connection.`);
    default:
      if (typeof e?.code === 'string' && /CERT|SSL|TLS/.test(e.code)) {
        return new FetchFailedError(`${url.host} has a TLS certificate that isn't trusted.`);
      }
      return new FetchFailedError(`Couldn't reach ${url.host}.`);
  }
}

function decoded(res: http.IncomingMessage): Readable {
  switch ((res.headers['content-encoding'] ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return res.pipe(zlib.createGunzip());
    case 'deflate':
      return res.pipe(zlib.createInflate());
    case 'br':
      return res.pipe(zlib.createBrotliDecompress());
    default:
      return res;
  }
}

async function readCapped(
  stream: Readable,
  maxBytes: number,
  overflow: 'error' | 'truncate',
): Promise<{ body: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = chunk as Buffer;
    if (size + buf.length > maxBytes) {
      stream.destroy();
      if (overflow === 'error') throw new ResponseTooLargeError(maxBytes);
      chunks.push(buf.subarray(0, maxBytes - size));
      return { body: Buffer.concat(chunks), truncated: true };
    }
    chunks.push(buf);
    size += buf.length;
  }
  return { body: Buffer.concat(chunks), truncated: false };
}

function send(
  url: URL,
  agent: http.Agent,
  method: string,
  headers: Record<string, string>,
  body: string | Buffer | undefined,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? https.request : http.request;
    const req = request(url, { method, headers, agent, signal }, resolve);
    req.on('error', reject);
    req.end(body);
  });
}

export async function guardedRequest(
  guard: NetGuard,
  rawUrl: string,
  opts: GuardedRequestOptions,
): Promise<GuardedResponse> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const maxRedirects = opts.maxRedirects ?? 5;
  if (opts.signal?.aborted) throw new RequestCancelledError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const cancel = () => controller.abort();
  opts.signal?.addEventListener('abort', cancel, { once: true });
  const failure = (err: unknown, at: URL) =>
    opts.signal?.aborted ? new RequestCancelledError() : describeNetworkError(err, at, timeoutMs);

  let url = guard.assertUrlAllowed(rawUrl);
  let method = (opts.method ?? 'GET').toUpperCase();
  let body = opts.body;
  let headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (!hasHeader(headers, 'accept-encoding')) headers['Accept-Encoding'] = 'gzip, deflate, br';
  if (body !== undefined && !hasHeader(headers, 'content-length')) {
    headers['Content-Length'] = String(Buffer.byteLength(body));
  }

  try {
    for (let hop = 0; ; hop++) {
      const agent =
        url.protocol === 'https:'
          ? opts.insecureTls
            ? guard.agents.httpsInsecure
            : guard.agents.https
          : guard.agents.http;
      let res: http.IncomingMessage;
      try {
        res = await send(url, agent, method, headers, body, controller.signal);
      } catch (err) {
        throw failure(err, url);
      }

      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (REDIRECTS.has(status) && location) {
        res.resume();
        if (hop >= maxRedirects) {
          throw new FetchFailedError(`Too many redirects (more than ${maxRedirects}).`);
        }
        let next: URL;
        try {
          next = guard.assertUrlAllowed(new URL(location, url).toString());
        } catch (err) {
          throw err instanceof HttpError ? err : new FetchFailedError('The redirect is not a URL.');
        }
        if (next.origin !== url.origin) headers = harmlessOnly(headers);
        if (
          (status === 303 && method !== 'HEAD') ||
          ((status === 301 || status === 302) && method === 'POST')
        ) {
          method = 'GET';
          body = undefined;
          headers = without(headers, BODY_HEADERS);
        }
        opts.onRedirect?.(next.toString());
        url = next;
        continue;
      }

      try {
        const { body: data, truncated } = await readCapped(
          decoded(res),
          opts.maxBytes,
          opts.overflow,
        );
        return {
          status,
          statusMessage: res.statusMessage ?? '',
          headers: res.headers,
          body: data,
          truncated,
          finalUrl: url.toString(),
        };
      } catch (err) {
        if (opts.signal?.aborted) throw new RequestCancelledError();
        if (err instanceof HttpError) throw err;
        if ((err as Error)?.name === 'AbortError') throw failure(err, url);
        throw new FetchFailedError(`${url.host} sent a response that couldn't be read.`);
      }
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', cancel);
  }
}
