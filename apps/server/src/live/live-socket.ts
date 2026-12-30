import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WorkspaceRole } from '@runvey/contracts';
import type { Logger } from 'pino';
import type { WebSocket } from 'ws';
import { WebSocketServer } from 'ws';
import { readCookie, SESSION_COOKIE } from '../auth/middleware.ts';
import { type Level, roleAllows } from '../auth/permissions.ts';
import type { SessionService } from '../auth/sessions.ts';
import { runInWorkspace, type WorkspaceContext } from '../context/request-context.ts';
import type { WorkspaceDirectory } from '../repositories/workspace-directory.ts';

// The one WebSocket endpoint: /api/live/{runs|recordings}/:id?workspace=<id>. Express never sees
// these requests, so this file does for them what the API middleware does for HTTP: a browser on
// another site is refused before the handshake (403), and after it the socket needs a signed-in
// session (else it closes with 4401) and the view's level in the workspace that owns the object
// (else 4404, the same as an id that doesn't exist: ids reveal nothing). The session and the
// access are checked again every 15 s, so signing out or being removed ends the view.

export const CLOSE_NOT_FOUND = 4404;
export const CLOSE_SIGNED_OUT = 4401;
const CLOSE_ERROR = 1011;

export type LiveState = 'live' | 'ended';
type WorkspaceCtx = Omit<WorkspaceContext, 'kind'>;

// One kind of thing that can be watched.
export type LiveSource = {
  // What the viewer needs in the workspace: `read` to watch a run, `write` to drive a recording.
  level: Level;
  // Runs in the workspace's context: whether the id names one of its objects, and if it's over.
  state(id: string): Promise<LiveState | undefined>;
  // Hands over a checked socket. allowed() checks the viewer again (at most once a second),
  // closing the socket when they may no longer watch; recordings call it before applying input.
  subscribe(id: string, ws: WebSocket, allowed: () => Promise<boolean>): void;
};

export type LiveSocketDeps = {
  sessions: SessionService;
  // Origins allowed besides the server's own (RUNVEY_PUBLIC_URL).
  trustedOrigins: readonly string[];
  workspaces: Pick<WorkspaceDirectory, 'access'>;
  runs: LiveSource;
  recordings?: LiveSource;
  // How often an open socket's session and access are checked again.
  recheckMs?: number;
  logger?: Pick<Logger, 'warn'>;
};

const PATH = /^\/api\/live\/(runs|recordings)\/([^/]+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What a viewer may send in one message (recordings send input events; runs send nothing).
const MAX_MESSAGE_BYTES = 64 * 1024;

function refuse(socket: Duplex, status: 403 | 404): void {
  const text = status === 403 ? 'Forbidden' : 'Not Found';
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

// A browser always sends Origin on a WebSocket handshake; a page on another site can't fake it.
function originAllowed(req: http.IncomingMessage, trusted: Set<string>): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (trusted.has(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function attachLiveSockets(server: http.Server, deps: LiveSocketDeps): void {
  const trusted = new Set(deps.trustedOrigins.map((o) => new URL(o).origin));
  const recheckMs = deps.recheckMs ?? 15_000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    // Anyone can send a handshake, signed in or not: a malformed address is refused, never thrown
    // (an exception here would take the whole server down).
    let url: URL;
    let id: string;
    let match: RegExpExecArray | null;
    try {
      url = new URL(req.url ?? '/', 'http://live');
      match = PATH.exec(url.pathname);
      id = decodeURIComponent(match?.[2] ?? '');
    } catch {
      return refuse(socket, 404);
    }
    if (!match) return refuse(socket, 404);
    if (!originAllowed(req, trusted)) return refuse(socket, 403);
    const kind = match[1] as 'runs' | 'recordings';
    const workspaceId = url.searchParams.get('workspace') ?? '';
    const token = readCookie(req, SESSION_COOKIE);
    wss.handleUpgrade(req, socket, head, (ws) => {
      open(ws, { kind, id, workspaceId, token }).catch((err: unknown) => {
        deps.logger?.warn({ err }, 'a live view failed');
        ws.close(CLOSE_ERROR);
      });
    });
  });

  // Who may watch, checked at the start and again every recheckMs.
  type Check = 'ok' | 'ended' | typeof CLOSE_SIGNED_OUT | typeof CLOSE_NOT_FOUND;
  const check = async (
    source: LiveSource | undefined,
    req: { id: string; workspaceId: string; token: string | undefined },
    userId?: string,
  ): Promise<{ result: Check; userId?: string; ctx?: WorkspaceCtx }> => {
    const found = await deps.sessions.lookup(req.token);
    if (!found || (userId && found.user.id !== userId)) return { result: CLOSE_SIGNED_OUT };
    const user = found.user;
    if (!source || !UUID.test(req.id) || !UUID.test(req.workspaceId)) {
      return { result: CLOSE_NOT_FOUND };
    }
    const access = await deps.workspaces.access(user.id, req.workspaceId);
    if (!access) return { result: CLOSE_NOT_FOUND };
    const role = WorkspaceRole.parse(access.role);
    if (!roleAllows(role, source.level)) return { result: CLOSE_NOT_FOUND };
    const ctx: WorkspaceCtx = {
      workspaceId: req.workspaceId,
      userId: user.id,
      role,
      actor: { kind: 'user', userId: user.id, name: user.username },
    };
    const state = await runInWorkspace(ctx, () => source.state(req.id));
    if (!state) return { result: CLOSE_NOT_FOUND };
    return { result: state === 'ended' ? 'ended' : 'ok', userId: user.id, ctx };
  };

  const end = (ws: WebSocket, result: Exclude<Check, 'ok'>) => {
    if (result === 'ended') {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'ended' }));
      ws.close(1000);
    } else ws.close(result);
  };

  async function open(
    ws: WebSocket,
    req: {
      kind: 'runs' | 'recordings';
      id: string;
      workspaceId: string;
      token: string | undefined;
    },
  ): Promise<void> {
    const source = req.kind === 'runs' ? deps.runs : deps.recordings;
    const first = await check(source, req);
    if (first.result !== 'ok' || !source)
      return end(ws, first.result === 'ok' ? CLOSE_NOT_FOUND : first.result);
    if (ws.readyState !== ws.OPEN) return;

    // One check at a time; a check less than a second old answers for itself.
    let checking: Promise<boolean> | undefined;
    let checkedAt = Date.now();
    const allowed = (maxAgeMs: number): Promise<boolean> => {
      if (ws.readyState !== ws.OPEN) return Promise.resolve(false);
      if (Date.now() - checkedAt < maxAgeMs) return Promise.resolve(true);
      checking ??= check(source, req, first.userId)
        .then(({ result }) => {
          if (result !== 'ok') {
            end(ws, result);
            return false;
          }
          checkedAt = Date.now();
          return true;
        })
        .catch(() => {
          ws.close(CLOSE_ERROR);
          return false;
        })
        .finally(() => {
          checking = undefined;
        });
      return checking;
    };
    const timer = setInterval(() => void allowed(0), recheckMs);
    ws.once('close', () => clearInterval(timer));
    const ctx = first.ctx as WorkspaceCtx;
    runInWorkspace(ctx, () => source.subscribe(req.id, ws, () => allowed(1000)));
  }
}
