import { AsyncLocalStorage } from 'node:async_hooks';
import type { WorkspaceRole } from '@runvey/contracts';

// Who is acting, and in which workspace, for the life of one request or background job.
//
// Workspace repositories read this to stamp and filter rows, so services never pass a workspace id
// by hand and can't forget to. There is no default: a repository used without a context throws
// (fails closed) instead of returning every workspace's data. Code that really needs every
// workspace (start-up maintenance, finding due schedules) says so with asSystem(), which is easy to
// find in review.
//
// AsyncLocalStorage follows awaits and promise continuations. It does not follow callbacks that
// event emitters fire from I/O; re-enter with runInContext() there.

export type Actor =
  | { kind: 'user'; userId: string; name: string }
  | { kind: 'token'; tokenId: string; name: string }
  | { kind: 'system'; name: string };

export type WorkspaceContext = {
  kind: 'workspace';
  workspaceId: string;
  // The signed-in user, when there is one.
  userId?: string;
  role: WorkspaceRole;
  actor: Actor;
};

export type SystemContext = {
  kind: 'system';
  // Why every workspace is being touched; shown in errors and logs.
  reason: string;
};

export type RequestContext = WorkspaceContext | SystemContext;

const storage = new AsyncLocalStorage<RequestContext>();

export const runInContext = <R>(ctx: RequestContext, fn: () => R): R => storage.run(ctx, fn);

// Runs fn in one workspace: a request, a scheduled run or a queued job.
export const runInWorkspace = <R>(ctx: Omit<WorkspaceContext, 'kind'>, fn: () => R): R =>
  storage.run({ kind: 'workspace', ...ctx }, fn);

// Runs fn with access to every workspace. Only for start-up work, maintenance and job discovery.
export const asSystem = <R>(reason: string, fn: () => R): R =>
  storage.run({ kind: 'system', reason }, fn);

export const currentContext = (): RequestContext | undefined => storage.getStore();

export class MissingContextError extends Error {
  constructor(what: string) {
    super(`${what} was used outside a workspace context. Wrap the caller in runInWorkspace().`);
    this.name = 'MissingContextError';
  }
}

// The current workspace context. Throws when there is none, and in system context.
export function requireWorkspace(what = 'Workspace data'): WorkspaceContext {
  const ctx = storage.getStore();
  if (ctx?.kind !== 'workspace') throw new MissingContextError(what);
  return ctx;
}

export function currentWorkspaceId(): string | undefined {
  const ctx = storage.getStore();
  return ctx?.kind === 'workspace' ? ctx.workspaceId : undefined;
}
