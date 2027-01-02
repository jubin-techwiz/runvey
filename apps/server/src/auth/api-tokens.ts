import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  type ApiToken,
  type ApiTokenList,
  type ApiTokenScope,
  type CreateApiTokenRequest,
  type CreatedApiToken,
  MAX_API_TOKENS,
} from '@runvey/contracts';
import type { RequestHandler, Response } from 'express';
import { asSystem, requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, HttpError, notFound, rateLimited } from '../errors.ts';
import { type ApiTokenListRow, ApiTokenRepository } from '../repositories/api-token-repository.ts';
import type { AuditSink } from './audit.ts';

// API tokens: "rv_pat_" and 43 URL-safe characters (256 random bits). Only the SHA-256 is stored,
// with the first 12 characters as the prefix. A token acts as its workspace, never as a person,
// and is accepted only under /api/ci (see tokenAuth), so a leaked one can start and read runs but
// can't read credentials, change settings or mint more tokens.

const TOKEN_RE = /^rv_pat_[A-Za-z0-9_-]{43}$/;
const PREFIX_LENGTH = 12;
const DAY_MS = 86_400_000;
const TOUCH_EVERY_MS = 60_000;
// Invalid tokens from one address: after this many in the window, that address gets 429.
const FAILURES = { max: 20, windowMs: 5 * 60_000 };
const CI_PATH = /^\/ci(\/|$)/i;

export type TokenPrincipal = {
  id: string;
  name: string;
  scope: ApiTokenScope;
  allowProduction: boolean;
  workspaceId: string;
};

export const newTokenSecret = (): string => `rv_pat_${randomBytes(32).toString('base64url')}`;
const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();

// The token behind this request, when tokenAuth accepted one.
export function apiTokenOf(res: Response): TokenPrincipal | undefined {
  const value: unknown = res.locals.token;
  return value && typeof value === 'object' && 'scope' in value
    ? (value as TokenPrincipal)
    : undefined;
}

const invalidToken = (res: Response) => {
  res.setHeader('WWW-Authenticate', 'Bearer realm="runvey", error="invalid_token"');
  return new HttpError(401, 'INVALID_TOKEN', 'This API token is not valid, expired or revoked.');
};

// 403 when the request's token lacks `scope` (run includes read). Session requests pass.
export function assertScope(res: Response, scope: ApiTokenScope): void {
  const token = apiTokenOf(res);
  if (!token || scope === 'read' || token.scope === 'run') return;
  res.setHeader(
    'WWW-Authenticate',
    'Bearer realm="runvey", error="insufficient_scope", scope="run"',
  );
  throw new HttpError(
    403,
    'INSUFFICIENT_SCOPE',
    'This token can only read. Create a token with the run scope to start runs.',
  );
}

export const requireScope =
  (scope: ApiTokenScope): RequestHandler =>
  (_req, res, next) => {
    assertScope(res, scope);
    next();
  };

// Invalid tokens per address in a sliding window, in memory, pruned as it is read.
class FailureWindow {
  private readonly seen = new Map<string, number[]>();

  // Records one failure; the seconds to wait when the address is over the limit.
  fail(address: string, now: number): number | undefined {
    const recent = (this.seen.get(address) ?? []).filter((t) => now - t < FAILURES.windowMs);
    if (recent.length >= FAILURES.max) {
      this.seen.set(address, recent);
      const oldest = recent[0] ?? now;
      return Math.max(1, Math.ceil((oldest + FAILURES.windowMs - now) / 1000));
    }
    recent.push(now);
    this.seen.set(address, recent);
    if (this.seen.size > 10_000) this.prune(now);
    return undefined;
  }

  private prune(now: number) {
    for (const [address, times] of this.seen) {
      if (times.every((t) => now - t >= FAILURES.windowMs)) this.seen.delete(address);
    }
  }
}

// Reads `Authorization: Bearer …` on /api/ci requests. A valid token runs the request as its
// workspace (authorize does that, from res.locals.token); an invalid one is 401, or 429 once an
// address has sent too many. Elsewhere, or without a Bearer header, the request goes on to the
// session rules, so a token is never accepted outside /api/ci.
export function tokenAuth(deps: { db: Db; now?: () => Date }): RequestHandler {
  const repo = new ApiTokenRepository(deps.db);
  const now = deps.now ?? (() => new Date());
  const failures = new FailureWindow();

  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header || !CI_PATH.test(req.path)) return next();
    const match = /^bearer(?:\s+(.*))?$/is.exec(header.trim());
    if (!match) return next();
    const presented = (match[1] ?? '').trim();
    const at = now();
    const found = TOKEN_RE.test(presented) ? await verify(repo, presented, at) : undefined;
    if (!found) {
      const wait = failures.fail(req.ip ?? 'unknown', at.getTime());
      if (wait !== undefined) {
        res.setHeader('Retry-After', String(wait));
        throw rateLimited('Too many invalid API tokens from this address. Try again later.');
      }
      throw invalidToken(res);
    }
    res.locals.token = found;
    next();
  };
}

async function verify(
  repo: ApiTokenRepository,
  secret: string,
  at: Date,
): Promise<TokenPrincipal | undefined> {
  const digest = sha256(secret);
  const candidates = await asSystem('find an API token', () =>
    repo.candidatesAcrossWorkspaces(secret.slice(0, PREFIX_LENGTH)),
  );
  const row = candidates.find((c) => {
    const stored = Buffer.from(c.hash, 'hex');
    return stored.length === digest.length && timingSafeEqual(stored, digest);
  });
  if (!row) return undefined;
  if (row.workspaceStatus !== 'active') return undefined;
  if (row.expiresAt && row.expiresAt.getTime() <= at.getTime()) return undefined;
  if (!row.lastUsedAt || at.getTime() - row.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
    await asSystem('note when an API token was used', () => repo.touchAcrossWorkspaces(row.id, at));
  }
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    allowProduction: row.allowProduction,
    workspaceId: row.workspaceId,
  };
}

// Listing, creating and revoking the current workspace's tokens (signed-in people only).
export class ApiTokenService {
  private readonly repo: ApiTokenRepository;
  private readonly audit: AuditSink;
  private readonly now: () => Date;

  constructor(deps: { db: Db; audit: AuditSink; now?: () => Date }) {
    this.repo = new ApiTokenRepository(deps.db);
    this.audit = deps.audit;
    this.now = deps.now ?? (() => new Date());
  }

  async list(): Promise<ApiTokenList> {
    const rows = await this.repo.list();
    return { tokens: rows.map((r) => this.view(r)) };
  }

  async create(input: CreateApiTokenRequest): Promise<CreatedApiToken> {
    if ((await this.repo.count()) >= MAX_API_TOKENS) {
      throw badRequest(`A workspace can have at most ${MAX_API_TOKENS} API tokens.`);
    }
    const secret = newTokenSecret();
    const at = this.now();
    const row = await this.repo.create({
      id: crypto.randomUUID(),
      name: input.name,
      scope: input.scope,
      prefix: secret.slice(0, PREFIX_LENGTH),
      hash: sha256(secret).toString('hex'),
      allowProduction: input.allowProduction,
      expiresAt:
        input.expiresInDays === null ? null : new Date(at.getTime() + input.expiresInDays * DAY_MS),
      createdBy: requireWorkspace().userId ?? null,
      createdAt: at,
    });
    this.record('api-token.created', row.id);
    return { token: this.view(await this.repo.withCreator(row)), secret };
  }

  async revoke(id: string): Promise<void> {
    if (!(await this.repo.delete(id))) throw notFound('No such API token.');
    this.record('api-token.revoked', id);
  }

  private view(row: ApiTokenListRow): ApiToken {
    return {
      id: row.id,
      name: row.name,
      scope: row.scope,
      prefix: row.prefix,
      allowProduction: row.allowProduction,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      expired: row.expiresAt !== null && row.expiresAt.getTime() <= this.now().getTime(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      createdBy: row.createdByName,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private record(type: string, targetId: string) {
    const ctx = requireWorkspace();
    this.audit.record({
      type,
      targetId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
  }
}
