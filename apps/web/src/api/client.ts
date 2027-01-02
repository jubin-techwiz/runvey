import { ErrorEnvelope, WORKSPACE_HEADER } from '@runvey/contracts';
import type { z } from 'zod';

// The one way the web app calls the Runvey API: same-origin, JSON, every answer parsed with its
// contract schema, every failure an ApiError with the server's code and message.

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

// The workspace calls are for. null: the caller's personal workspace (the server's default).
let currentWorkspace: string | null = null;
const workspaceListeners = new Set<() => void>();

export function setCurrentWorkspace(id: string | null): void {
  if (id === currentWorkspace) return;
  currentWorkspace = id;
  for (const l of workspaceListeners) l();
}
export const getCurrentWorkspace = (): string | null => currentWorkspace;
export function subscribeWorkspace(listener: () => void): () => void {
  workspaceListeners.add(listener);
  return () => workspaceListeners.delete(listener);
}

// Told about every 401, so the session can end in one place.
let onUnauthenticated: (() => void) | undefined;
export function setUnauthenticatedHandler(handler: (() => void) | undefined): void {
  onUnauthenticated = handler;
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Query = Record<string, string | number | boolean | undefined | null>;

export type ApiOptions<S extends z.ZodType> = {
  schema: S;
  body?: unknown;
  query?: Query;
  // Another workspace than the current one (null: personal).
  workspaceId?: string | null;
  signal?: AbortSignal;
};

const NETWORK = "Can't reach Runvey. Check that the server is running.";

function urlFor(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return `/api${path}${qs ? `?${qs}` : ''}`;
}

async function errorFrom(res: Response): Promise<ApiError> {
  const parsed = ErrorEnvelope.safeParse(await res.json().catch(() => null));
  if (parsed.success)
    return new ApiError(res.status, parsed.data.error.code, parsed.data.error.message);
  return new ApiError(res.status, 'HTTP_ERROR', `Runvey answered ${res.status}.`);
}

// Sends a call and returns the response once it's known to be OK; failures become ApiErrors.
async function send(
  method: Method,
  path: string,
  opts: Omit<ApiOptions<z.ZodType>, 'schema'>,
  accept: string,
): Promise<Response> {
  const headers: Record<string, string> = { accept };
  const workspace = opts.workspaceId === undefined ? currentWorkspace : opts.workspaceId;
  if (workspace) headers[WORKSPACE_HEADER] = workspace;
  // FormData and files go as they are (an uploaded file is its own bytes, with its own type).
  const isForm = opts.body instanceof FormData;
  const isBlob = opts.body instanceof Blob;
  if (isBlob) headers['content-type'] = (opts.body as Blob).type || 'application/octet-stream';
  else if (opts.body !== undefined && !isForm) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(urlFor(path, opts.query), {
      method,
      headers,
      credentials: 'same-origin',
      ...(opts.body !== undefined
        ? { body: isForm || isBlob ? (opts.body as FormData | Blob) : JSON.stringify(opts.body) }
        : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', NETWORK);
  }
  if (!res.ok) {
    const error = await errorFrom(res);
    if (error.status === 401) onUnauthenticated?.();
    throw error;
  }
  return res;
}

export async function api<S extends z.ZodType>(
  method: Method,
  path: string,
  opts: ApiOptions<S>,
): Promise<z.infer<S>> {
  const res = await send(method, path, opts, 'application/json');
  const data = await res.json().catch(() => undefined);
  const parsed = opts.schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError(
      res.status,
      'INVALID_RESPONSE',
      'Runvey sent an answer this page doesn’t understand. Reload the page.',
    );
  }
  return parsed.data;
}

// A call whose answer is a file (a PDF), as a Blob with the server's content type.
export async function apiBlob(
  method: Method,
  path: string,
  opts: Omit<ApiOptions<z.ZodType>, 'schema'> = {},
): Promise<Blob> {
  const res = await send(method, path, opts, '*/*');
  const type = res.headers.get('content-type') ?? 'application/octet-stream';
  return new Blob([await res.arrayBuffer()], { type });
}
