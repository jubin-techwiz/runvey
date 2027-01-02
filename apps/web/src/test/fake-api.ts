import { vi } from 'vitest';

// A stand-in for the Runvey API in tests: fetch answers from a table of "METHOD /path" handlers.
// Unlisted calls answer 404 with an error envelope, like the real API.

export type FakeCall = { method: string; path: string; headers: Headers; body: unknown };
// raw: a body sent as it is (an event stream), with its content type.
type Reply = { status?: number; body?: unknown; raw?: BodyInit; contentType?: string };
export type FakeHandler = (call: FakeCall) => Reply | Promise<Reply>;

export const SIGNED_IN_USER = {
  id: 'u1',
  username: 'olive',
  displayName: 'Olive Owner',
  email: null,
  instanceRole: 'owner',
} as const;

export const PERSONAL_WORKSPACE = {
  id: 'w-personal',
  name: 'Personal',
  kind: 'personal',
  description: null,
  status: 'active',
  role: 'owner',
  memberCount: 1,
  createdAt: '2026-12-27T00:00:00.000Z',
  archivedAt: null,
} as const;

// A signed-in owner with one empty personal workspace.
export const DEFAULT_HANDLERS: Record<string, FakeHandler> = {
  'GET /api/auth/state': () => ({ body: { state: 'signed-in', user: SIGNED_IN_USER } }),
  'GET /api/workspaces': () => ({ body: { workspaces: [PERSONAL_WORKSPACE] } }),
  'GET /api/environments': () => ({ body: { environments: [] } }),
  'GET /api/preferences/environment': () => ({ body: { environmentId: null } }),
  'GET /api/sources': () => ({ body: { sources: [] } }),
  'GET /api/apis': () => ({ body: { apis: [], total: 0 } }),
  'GET /api/apis/tags': () => ({ body: { tags: [] } }),
  'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
  'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
  'GET /api/home': () => ({
    body: {
      since: '2026-12-26T00:00:00.000Z',
      newFailures: [],
      totals: { runs: 0, passed: 0, failed: 0, passPercent: null, avgDurationMs: null },
      previous: null,
      trend: [],
      recent: [],
      slowestEndpoints: [],
      checklist: { hasApi: false, hasTest: false, hasRun: false, hasSchedule: false },
      schedules: [],
    },
  }),
  'POST /api/home/seen': () => ({ body: { ok: true } }),
  'GET /api/schedules': () => ({ body: { schedules: [] } }),
  'GET /api/alert-channels': () => ({ body: { channels: [], emailAvailable: false } }),
  // A fresh instance: no AI provider yet.
  'GET /api/ai/status': () => ({ body: { available: false, reason: 'not_configured' } }),
  // Help ships with the server; tests that need articles add their own.
  'GET /api/help': () => ({
    body: {
      collections: [],
      types: ['tutorial', 'how-to', 'concept', 'troubleshooting', 'reference'],
      articles: [],
      screens: [],
    },
  }),
  'GET /api/help/whats-new': () => ({ body: { releases: [] } }),
  'GET /api/help/search': () => ({ body: { hits: [] } }),
  // Any environment's check (see ENVIRONMENT_CHECK): nothing missing.
  'GET /api/environments/:id/check': () => ({ body: { gaps: [] } }),
};

// The one route matched by pattern: tests override it with this key, or with an exact path.
const ENVIRONMENT_CHECK = /^\/api\/environments\/[^/]+\/check$/;

// Like fetch, a reply still waited for rejects with AbortError when the request's signal aborts.
function abortable<T>(reply: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return reply;
  const abortError = () => new DOMException('The operation was aborted.', 'AbortError');
  if (signal.aborted) return Promise.reject(abortError());
  return Promise.race([
    reply,
    new Promise<never>((_ok, fail) =>
      signal.addEventListener('abort', () => fail(abortError()), { once: true }),
    ),
  ]);
}

export function installFakeApi(overrides: Record<string, FakeHandler> = {}) {
  const handlers = { ...DEFAULT_HANDLERS, ...overrides };
  const calls: FakeCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(
      typeof input === 'string' ? input : input.toString(),
      window.location.origin,
    );
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const call = { method, path: url.pathname + url.search, headers, body };
    calls.push(call);
    const handler =
      handlers[`${method} ${url.pathname}`] ??
      (method === 'GET' && ENVIRONMENT_CHECK.test(url.pathname)
        ? handlers['GET /api/environments/:id/check']
        : undefined);
    const reply = handler
      ? await abortable(Promise.resolve(handler(call)), init.signal)
      : {
          status: 404,
          body: { error: { code: 'NOT_FOUND', message: `No API route ${method} ${url.pathname}` } },
        };
    if (reply.raw !== undefined)
      return new Response(reply.raw, {
        status: reply.status ?? 200,
        headers: { 'content-type': reply.contentType ?? 'text/event-stream' },
      });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock, handlers };
}
