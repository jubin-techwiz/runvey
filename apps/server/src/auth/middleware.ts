import type { Request, RequestHandler, Response } from 'express';
import { HttpError, unauthenticated } from '../errors.ts';
import type { UserRow } from '../repositories/user-repository.ts';
import type { SessionService } from './sessions.ts';

export const SESSION_COOKIE = 'runvey_sid';

export type SignedIn = { user: UserRow; sessionKey: string; sessionId: string };

// The signed-in person for this request, set by `authenticate`.
export function signedIn(res: Response): SignedIn | undefined {
  const value: unknown = res.locals.auth;
  return value && typeof value === 'object' && 'user' in value ? (value as SignedIn) : undefined;
}

export function requireSignedIn(res: Response): SignedIn {
  const auth = signedIn(res);
  if (!auth) throw unauthenticated();
  return auth;
}

export function readCookie(req: Pick<Request, 'headers'>, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

// Reads the session cookie and, when it names a live session, records who is signed in.
export function authenticate(sessions: SessionService): RequestHandler {
  return async (req, res, next) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) {
      const found = await sessions.lookup(token);
      if (found) {
        const auth: SignedIn = {
          user: found.user,
          sessionKey: found.key,
          sessionId: found.publicId,
        };
        res.locals.auth = auth;
      }
    }
    next();
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Refuses state-changing requests sent from another site (cross-site request forgery).
// Browsers label every request with Sec-Fetch-Site; older ones send at least Origin. A request with
// neither did not come from a browser page, so it carries no ambient cookie risk. Same approach as
// Go's net/http CrossOriginProtection.
export function originCheck(trustedOrigins: readonly string[]): RequestHandler {
  const trusted = new Set(trustedOrigins.map((o) => new URL(o).origin));
  const refuse = () =>
    new HttpError(403, 'ORIGIN_MISMATCH', 'This request came from another site and was refused.');
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && trusted.has(origin)) return next();
    const site = req.headers['sec-fetch-site'];
    if (typeof site === 'string') {
      return site === 'same-origin' || site === 'none' ? next() : next(refuse());
    }
    if (!origin) return next();
    let host: string | undefined;
    try {
      host = new URL(origin).host;
    } catch {
      return next(refuse());
    }
    return host === req.headers.host ? next() : next(refuse());
  };
}
