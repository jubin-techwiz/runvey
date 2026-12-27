import { createHash, randomBytes } from 'node:crypto';
import type { SessionRepository } from '../repositories/session-repository.ts';
import type { UserRow } from '../repositories/user-repository.ts';

const MAX_PER_USER = 20;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export type SessionLimits = {
  idleMs: number;
  maxMs: number;
  now?: () => number;
};

export type SessionView = {
  publicId: string;
  createdAt: Date;
  lastSeenAt: Date;
  ip: string | null;
  userAgent: string | null;
};

export const sessionKeyOf = (token: string) => createHash('sha256').update(token).digest('hex');
// A session's id as shown to its user (to sign it out): a prefix of the stored key, never the token.
export const publicIdOf = (key: string) => key.slice(0, 16);

// Server-side sessions. The browser holds a random 256-bit token; the database keeps only its
// SHA-256, so reading the sessions table yields no usable cookie. A session ends after being idle for
// idleMs, after maxMs regardless of activity, when its user is disabled, or when it is deleted
// (sign-out, password change, or a revoked membership).
export class SessionService {
  private readonly now: () => number;
  // Activity extends a session, but writing on every request is wasteful: at most once a minute.
  private readonly touchEveryMs: number;

  private readonly repo: SessionRepository;
  private readonly limits: SessionLimits;

  constructor(repo: SessionRepository, limits: SessionLimits) {
    this.repo = repo;
    this.limits = limits;
    this.now = limits.now ?? Date.now;
    this.touchEveryMs = Math.min(60_000, limits.idleMs / 4);
  }

  // Starts a session and returns its token (for the cookie, never stored) and stored key.
  async create(userId: string, client: { ip?: string; userAgent?: string }) {
    const token = randomBytes(32).toString('base64url');
    const key = sessionKeyOf(token);
    await this.repo.insert({
      id: key,
      userId,
      ip: client.ip ?? null,
      userAgent: client.userAgent?.slice(0, 512) ?? null,
      at: new Date(this.now()),
    });
    await this.repo.trimForUser(userId, MAX_PER_USER);
    return { token, key, publicId: publicIdOf(key) };
  }

  async lookup(
    token: string | undefined,
  ): Promise<{ user: UserRow; key: string; publicId: string } | undefined> {
    if (!token || !TOKEN_RE.test(token)) return undefined;
    const key = sessionKeyOf(token);
    const found = await this.repo.findWithUser(key);
    if (!found) return undefined;
    const now = this.now();
    const { session, user } = found;
    if (!this.isLive(session.createdAt, session.lastSeenAt, now)) {
      await this.repo.delete(key);
      return undefined;
    }
    if (user.status !== 'active') return undefined;
    if (now - session.lastSeenAt.getTime() > this.touchEveryMs)
      await this.repo.touch(key, new Date(now));
    return { user, key, publicId: publicIdOf(key) };
  }

  async end(token: string | undefined): Promise<void> {
    if (token && TOKEN_RE.test(token)) await this.repo.delete(sessionKeyOf(token));
  }

  // Ends one of the user's sessions by its public id; returns the stored key when one was found.
  async endByPublicId(userId: string, publicId: string): Promise<string | undefined> {
    if (!/^[0-9a-f]{16}$/.test(publicId)) return undefined;
    return this.repo.deleteByPublicId(userId, publicId);
  }

  // Ends every session of the user except keepKey. Returns how many ended.
  async endOthers(userId: string, keepKey?: string): Promise<number> {
    return this.repo.deleteForUser(userId, keepKey);
  }

  async list(userId: string): Promise<SessionView[]> {
    const now = this.now();
    return (await this.repo.listForUser(userId))
      .filter((s) => this.isLive(s.createdAt, s.lastSeenAt, now))
      .map((s) => ({
        publicId: publicIdOf(s.id),
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        ip: s.ip,
        userAgent: s.userAgent,
      }));
  }

  // Deletes expired sessions. Run on a timer; lookups also delete expired sessions they meet.
  async sweep(): Promise<number> {
    const now = this.now();
    return this.repo.deleteExpired(
      new Date(now - this.limits.idleMs),
      new Date(now - this.limits.maxMs),
    );
  }

  private isLive(createdAt: Date, lastSeenAt: Date, now: number): boolean {
    return (
      now - createdAt.getTime() <= this.limits.maxMs &&
      now - lastSeenAt.getTime() <= this.limits.idleMs
    );
  }
}
