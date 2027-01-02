import { WORKSPACE_HEADER, WorkspaceRole } from '@runvey/contracts';
import type { Request, RequestHandler, Response } from 'express';
import { runInWorkspace } from '../context/request-context.ts';
import { conflict, forbidden, unauthenticated } from '../errors.ts';
import type { UserRow } from '../repositories/user-repository.ts';
import type { WorkspaceDirectory, WorkspaceRow } from '../repositories/workspace-directory.ts';
import { apiTokenOf, assertScope } from './api-tokens.ts';
import { signedIn } from './middleware.ts';

// What a route needs, from least to most:
//  public   – anyone, signed in or not (health, sign-in itself)
//  user     – any signed-in person; no workspace is involved (their own sessions, their workspace list)
//  read     – see things in the workspace (every role)
//  write    – create, change, delete and run things (editor and up)
//  manage   – the workspace itself: name, members, invitations (admin and owner)
//  instance – Runvey administration (instance owner and admins), whatever the workspace
export type Level = 'public' | 'user' | 'read' | 'write' | 'manage' | 'instance';

const ROLE_ALLOWS: Record<WorkspaceRole, ReadonlyArray<Level>> = {
  owner: ['read', 'write', 'manage'],
  admin: ['read', 'write', 'manage'],
  editor: ['read', 'write'],
  viewer: ['read'],
};

// Whether a workspace role grants a workspace level. Roles never grant public, user or instance.
export const roleAllows = (role: WorkspaceRole, level: Level): boolean =>
  ROLE_ALLOWS[role].includes(level);

// Every API route (path below /api, as registered) and the level it needs. One table for the whole
// API: a route missing here needs instance admin (fails closed), and test/permissions.test.ts fails
// until it is listed.
export const ROUTE_LEVELS: Readonly<Record<string, Level>> = {
  'GET /health': 'public',
  'GET /ready': 'public',
  'GET /openapi.json': 'public',
  'GET /auth/state': 'public',
  'POST /auth/setup': 'public',
  'POST /auth/login': 'public',
  'POST /auth/logout': 'public',
  'POST /auth/password': 'user',
  'GET /auth/sessions': 'user',
  'DELETE /auth/sessions/:id': 'user',
  'POST /invitations/preview': 'public',
  'POST /invitations/accept': 'public',
  'GET /workspaces': 'user',
  'POST /workspaces': 'instance',
  'PATCH /workspaces/:id': 'manage',
  'POST /workspaces/:id/archive': 'manage',
  'POST /workspaces/:id/restore': 'manage',
  'GET /workspaces/:id/members': 'read',
  'GET /workspaces/:id/member-candidates': 'manage',
  'POST /workspaces/:id/members': 'manage',
  'PATCH /workspaces/:id/members/:userId': 'manage',
  'DELETE /workspaces/:id/members/:userId': 'manage',
  'POST /workspaces/:id/invitations': 'manage',
  'GET /users': 'instance',
  'GET /environments': 'read',
  'POST /environments': 'write',
  'GET /environments/:id': 'read',
  'PATCH /environments/:id': 'write',
  'DELETE /environments/:id': 'write',
  'POST /environments/:id/duplicate': 'write',
  'GET /environments/:id/check': 'read',
  'POST /imports/discover': 'write',
  'POST /imports': 'write',
  'POST /imports/upload': 'write',
  'GET /sources': 'read',
  'DELETE /sources/:id': 'write',
  'POST /sources/:id/reimport/preview': 'write',
  'POST /sources/:id/reimport/apply': 'write',
  'GET /apis': 'read',
  'GET /apis/tags': 'read',
  'GET /apis/:id': 'read',
  'PATCH /apis/:id': 'write',
  // Sends with the workspace's stored credentials.
  'POST /try': 'write',
  'GET /tests': 'read',
  'POST /tests/from-apis': 'write',
  'POST /tests/bulk-delete': 'write',
  'POST /tests/:id/duplicate': 'write',
  'POST /test-cases': 'write',
  'GET /test-cases/:id': 'read',
  'PATCH /test-cases/:id': 'write',
  'DELETE /test-cases/:id': 'write',
  'POST /request-files': 'write',
  'GET /request-files/:id': 'read',
  'POST /workflows': 'write',
  'GET /workflows/:id': 'read',
  'PATCH /workflows/:id': 'write',
  'DELETE /workflows/:id': 'write',
  'GET /workflows/:id/versions': 'read',
  'GET /workflows/:id/versions/:version': 'read',
  'POST /workflows/:id/versions/:version/restore': 'write',
  'POST /suites': 'write',
  'GET /suites/:id': 'read',
  'PATCH /suites/:id': 'write',
  'DELETE /suites/:id': 'write',
  // Running sends with the workspace's stored credentials, like Try.
  'POST /runs': 'write',
  'GET /runs': 'read',
  'GET /runs/:id': 'read',
  'POST /runs/:id/resume': 'write',
  'POST /runs/:id/cancel': 'write',
  'DELETE /runs/:id': 'write',
  'GET /runs/:id/screenshots/:n': 'read',
  // Recording drives a browser in the workspace's name: write, even to watch its events.
  'POST /recordings': 'write',
  'GET /recordings/:id': 'write',
  'POST /recordings/:id/stop': 'write',
  'POST /recordings/:id/review': 'write',
  'POST /recordings/:id/secrets': 'write',
  'DELETE /recordings/:id/events/:seq': 'write',
  'GET /recordings/:id/screenshots/:seq': 'write',
  'DELETE /recordings/:id': 'write',
  'GET /workspaces/:workspaceId/recordings/:id/stream': 'write',
  // API workflow drafts: a capture runs the workflow, a preview sends its calls.
  'POST /recordings/:id/api-draft': 'write',
  'POST /api-drafts/from-run': 'write',
  'POST /api-drafts/capture-run': 'write',
  'POST /api-drafts/preview-run': 'write',
  'POST /api-drafts/create': 'write',
  'GET /workspaces/:workspaceId/runs/:runId/events': 'read',
  'GET /schedules': 'read',
  'POST /schedules': 'write',
  'GET /schedules/preview': 'read',
  'GET /schedules/:id': 'read',
  'PATCH /schedules/:id': 'write',
  'DELETE /schedules/:id': 'write',
  'POST /schedules/:id/run': 'write',
  'GET /schedules/:id/events': 'read',
  // AI (M4b): providers and caps are the instance admins'; a workspace's switch and usage its managers'.
  'GET /instance/ai/providers': 'instance',
  'POST /instance/ai/providers': 'instance',
  'PATCH /instance/ai/providers/:id': 'instance',
  'DELETE /instance/ai/providers/:id': 'instance',
  'POST /instance/ai/providers/:id/test': 'instance',
  'POST /instance/ai/probe/models': 'instance',
  'POST /instance/ai/probe/message': 'instance',
  'GET /instance/ai/workspaces/:workspaceId': 'instance',
  'PATCH /instance/ai/workspaces/:workspaceId': 'instance',
  'GET /help': 'user',
  'GET /help/articles/:id': 'user',
  'GET /help/search': 'user',
  'GET /help/whats-new': 'user',
  'GET /ai/status': 'read',
  'GET /ai/settings': 'manage',
  'PATCH /ai/settings': 'manage',
  'GET /ai/usage': 'manage',
  // The assistant and its history: each person's own.
  'POST /ai/chat': 'read',
  'POST /ai/help/ask': 'read',
  'POST /ai/tools/rewrite': 'read',
  'POST /tools/pdf': 'user',
  'GET /ai/conversations': 'read',
  'DELETE /ai/conversations': 'read',
  'GET /ai/conversations/:id': 'read',
  'DELETE /ai/conversations/:id': 'read',
  // Explaining and reviewing read; the others propose changes, so they need write.
  'POST /ai/actions/explain-failure': 'read',
  'POST /ai/actions/review-workflow': 'read',
  'POST /ai/actions/fix-selector': 'write',
  'POST /ai/actions/improve-recording': 'write',
  'POST /ai/actions/generate-tests': 'write',
  'POST /ai/actions/suggest-assertions': 'write',
  'GET /alert-channels': 'read',
  'POST /alert-channels': 'write',
  'PATCH /alert-channels/:id': 'write',
  'DELETE /alert-channels/:id': 'write',
  'POST /alert-channels/:id/test': 'write',
  'GET /api-tokens': 'read',
  'POST /api-tokens': 'manage',
  'DELETE /api-tokens/:id': 'manage',
  // The CI API (routes/ci.ts): an API token's scope, or a member's role, decides.
  'GET /ci/targets': 'read',
  'POST /ci/runs': 'write',
  'GET /ci/runs/:id': 'read',
  'GET /ci/runs/:id/junit': 'read',
  'DELETE /ci/runs/:id': 'write',
  'GET /ci/runvey-ci.sh': 'public',
  'GET /home': 'read',
  // Your own last visit, even as a viewer.
  'POST /home/seen': 'read',
  // Choosing which environment you work against is yours to do, even as a viewer.
  'GET /preferences/environment': 'read',
  'PUT /preferences/environment': 'read',
};

// The only write an archived workspace accepts.
const ALLOWED_WHEN_ARCHIVED = new Set(['POST /workspaces/:id/restore']);

const STRICTNESS: Record<Level, number> = {
  public: 0,
  user: 1,
  read: 2,
  write: 3,
  manage: 4,
  instance: 5,
};

type Compiled = { key: string; method: string; re: RegExp; level: Level };

const compile = (levels: Readonly<Record<string, Level>>): Compiled[] =>
  Object.entries(levels).map(([key, level]) => {
    const [method = '', pattern = ''] = key.split(' ');
    const source = pattern
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\/:[A-Za-z]+/g, '/[^/]+');
    // Case-insensitive, as Express routes are: a path must never dodge its level by case.
    return { key, method, re: new RegExp(`^${source}/?$`, 'i'), level };
  });

const BASE = compile(ROUTE_LEVELS);

// The listed route a request matches, with its level; the strictest when several match.
export function levelFor(
  method: string,
  path: string,
  extra: Readonly<Record<string, Level>> = {},
): { key: string; level: Level } | undefined {
  const m = method === 'HEAD' ? 'GET' : method;
  const table = Object.keys(extra).length ? [...BASE, ...compile(extra)] : BASE;
  const hits = table.filter((r) => r.method === m && r.re.test(path));
  if (hits.length === 0) return undefined;
  const top = hits.reduce((a, b) => (STRICTNESS[b.level] > STRICTNESS[a.level] ? b : a));
  return { key: top.key, level: top.level };
}

type RouteLayer = {
  route?: { path: unknown; methods: Record<string, boolean> };
  handle: unknown;
  slash?: boolean;
};

const stackOf = (handle: unknown): RouteLayer[] | undefined => {
  if (typeof handle !== 'function' || !('stack' in handle)) return undefined;
  return Array.isArray(handle.stack) ? (handle.stack as RouteLayer[]) : undefined;
};

// Every route registered on an Express router and the routers mounted on it, as METHOD and path.
// Routers must be mounted without a path, so each route's path is its full path below /api.
export function listRoutes(router: unknown): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  for (const layer of stackOf(router) ?? []) {
    if (layer.route) {
      const { path, methods } = layer.route;
      if (typeof path !== 'string') throw new Error('API routes must use string paths');
      for (const method of Object.keys(methods)) {
        out.push({ method: method === '_all' ? 'ALL' : method.toUpperCase(), path });
      }
      continue;
    }
    const nested = stackOf(layer.handle);
    if (nested?.some((l) => l.route || stackOf(l.handle))) {
      if (!layer.slash)
        throw new Error('Mount API routers without a path: routes carry their full path');
      out.push(...listRoutes(layer.handle));
    }
  }
  return out;
}

export const isInstanceAdmin = (user: UserRow) =>
  user.status === 'active' && (user.instanceRole === 'owner' || user.instanceRole === 'admin');

export type WorkspaceAccess = { workspace: WorkspaceRow; role: WorkspaceRole };

// The workspace a request runs in and the caller's role there, set by `authorize`.
export function workspaceAccess(res: Response): WorkspaceAccess {
  const value: unknown = res.locals.workspaceAccess;
  if (!value || typeof value !== 'object' || !('workspace' in value)) {
    throw new Error('workspaceAccess() used on a route without a workspace level');
  }
  return value as WorkspaceAccess;
}

// Routes under /workspaces/:id act on that workspace, whatever the header says.
function requestedWorkspace(req: Request): string | undefined {
  const path = /^\/workspaces\/([^/]+)(?:\/|$)/.exec(req.path);
  if (path?.[1]) return decodeURIComponent(path[1]);
  const header = req.headers[WORKSPACE_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  return value?.trim() || undefined;
}

const NO_ACCESS = "You don't have access to this workspace.";

// Checks every API request against ROUTE_LEVELS and, for workspace levels, resolves the workspace
// (the header, else the caller's personal one) and runs the rest of the request in its context.
export function authorize(deps: {
  directory: WorkspaceDirectory;
  // Levels for routes added through createApp's `extend` (tests and add-on modules).
  extraLevels?: Readonly<Record<string, Level>>;
  // The API router, to tell an unlisted route (instance admin only) from no route at all (404).
  apiRouter: unknown;
}): RequestHandler {
  const extra = deps.extraLevels ?? {};
  let registered: Compiled[] | undefined;
  const isRegistered = (method: string, path: string) => {
    registered ??= compile(
      Object.fromEntries(
        listRoutes(deps.apiRouter).map((r) => [`${r.method} ${r.path}`, 'instance' as Level]),
      ),
    );
    return registered.some((r) => (r.method === method || r.method === 'ALL') && r.re.test(path));
  };

  return async (req, res, next) => {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const match = levelFor(method, req.path, extra);
    if (!match && !isRegistered(method, req.path)) return next(); // no such route: the API 404 answers
    const level: Level = match?.level ?? 'instance';
    if (level === 'public') return next();

    // An API token (tokenAuth accepts one only under /ci) acts as its workspace: read routes need
    // the read scope, write routes the run scope, and nothing else is open to it.
    const token = apiTokenOf(res);
    if (token) {
      if (level !== 'read' && level !== 'write') {
        throw forbidden("An API token can't do this.");
      }
      assertScope(res, level === 'write' ? 'run' : 'read');
      runInWorkspace(
        {
          workspaceId: token.workspaceId,
          role: token.scope === 'run' ? 'editor' : 'viewer',
          actor: { kind: 'token', tokenId: token.id, name: token.name },
        },
        next,
      );
      return;
    }

    const auth = signedIn(res);
    if (!auth) throw unauthenticated();
    if (level === 'user') return next();
    if (level === 'instance') {
      if (!isInstanceAdmin(auth.user)) throw forbidden('Only a Runvey admin can do this.');
      return next();
    }

    const userId = auth.user.id;
    const workspaceId = requestedWorkspace(req) ?? (await deps.directory.personalOf(userId))?.id;
    const found = workspaceId ? await deps.directory.access(userId, workspaceId) : undefined;
    // A workspace that doesn't exist gets the same answer as one you're not in: ids reveal nothing.
    if (!found) throw forbidden(NO_ACCESS);
    const role = WorkspaceRole.parse(found.role);
    if (!roleAllows(role, level)) {
      throw forbidden(
        level === 'manage'
          ? 'Only an owner or admin of this workspace can do this.'
          : "Your role in this workspace doesn't allow this.",
      );
    }
    if (
      found.workspace.status === 'archived' &&
      level !== 'read' &&
      !ALLOWED_WHEN_ARCHIVED.has(match?.key ?? '')
    ) {
      throw conflict('This workspace is archived.');
    }
    const access: WorkspaceAccess = { workspace: found.workspace, role };
    res.locals.workspaceAccess = access;
    runInWorkspace(
      {
        workspaceId: found.workspace.id,
        userId,
        role,
        actor: { kind: 'user', userId, name: auth.user.username },
      },
      next,
    );
  };
}
