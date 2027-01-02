import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import type { NetGuard } from './net-guard.ts';

// A fetch-shaped function for SDKs that take a custom fetch (the AI providers). Unlike
// guardedRequest, which buffers the whole body, it hands back a streaming Response, so server-sent
// events arrive as they are sent. Connections go through the guard's agents, whose lookup checks
// every resolved address; IP literals are checked before the request. Redirects are never
// followed: a 3xx comes back as it is.
export function createGuardedFetch(guard: NetGuard): typeof fetch {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = guard.assertUrlAllowed(req.url);
    const secure = url.protocol === 'https:';
    const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      headers[key] = value;
    });
    if (body && headers['content-length'] === undefined) {
      headers['content-length'] = String(body.length);
    }
    const signal = init?.signal ?? undefined;
    signal?.throwIfAborted();

    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => {
        const err = new DOMException('The request was aborted.', 'AbortError');
        outgoing.destroy(err);
        incoming?.destroy(err);
        reject(err);
      };
      let incoming: http.IncomingMessage | undefined;
      const outgoing = (secure ? https : http).request(
        url,
        { method: req.method, headers, agent: secure ? guard.agents.https : guard.agents.http },
        (res) => {
          incoming = res;
          const status = res.statusCode ?? 502;
          const out = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) for (const v of value) out.append(key, v);
            else if (value !== undefined) out.set(key, String(value));
          }
          res.on('close', () => signal?.removeEventListener('abort', onAbort));
          const noBody = status === 204 || status === 304 || req.method === 'HEAD';
          resolve(
            new Response(noBody ? null : (Readable.toWeb(res) as NodeWebStream as ReadableStream), {
              status,
              statusText: res.statusMessage ?? '',
              headers: out,
            }),
          );
        },
      );
      signal?.addEventListener('abort', onAbort, { once: true });
      outgoing.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      });
      outgoing.end(body);
    });
  };
}
