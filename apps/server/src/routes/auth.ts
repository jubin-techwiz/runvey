import { randomBytes } from 'node:crypto';
import {
  AcceptInvitationRequest,
  type AuthState,
  type AuthUser,
  ChangePasswordRequest,
  InstanceRole,
  type InvitationInfo,
  InvitationPreviewRequest,
  LoginRequest,
  type OkResponse,
  type SessionList,
  SetupRequest,
  type SignedInResponse,
} from '@runvey/contracts';
import { type CookieOptions, type Request, type Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuditSink } from '../auth/audit.ts';
import type { LoginThrottle } from '../auth/login-throttle.ts';
import { readCookie, requireSignedIn, SESSION_COOKIE, signedIn } from '../auth/middleware.ts';
import {
  Gate,
  GateBusyError,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from '../auth/password.ts';
import { type SessionService, sessionKeyOf } from '../auth/sessions.ts';
import type { SetupCode } from '../auth/setup.ts';
import type { Env } from '../config/env.ts';
import type { Db } from '../db/client.ts';
import {
  badRequest,
  conflict,
  forbidden,
  gone,
  notFound,
  rateLimited,
  unauthenticated,
  unavailable,
} from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import { InvitationRepository, type InvitationRow } from '../repositories/invitation-repository.ts';
import {
  isUniqueViolation,
  UserRepository,
  type UserRow,
} from '../repositories/user-repository.ts';
import { WorkspaceDirectory } from '../repositories/workspace-directory.ts';
import { AccountService } from '../services/account-service.ts';

export type AuthRouterDeps = {
  db: Db;
  env: Env;
  sessions: SessionService;
  throttle: LoginThrottle;
  audit: AuditSink;
  // Present only while the instance has no accounts.
  setupCode: SetupCode | undefined;
};

const WRONG_CREDENTIALS = 'Wrong username or password.';
const INVITATION_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function toAuthUser(user: UserRow): AuthUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    instanceRole: InstanceRole.parse(user.instanceRole),
  };
}

// Per client address, on top of the per-account lock: slows guessing across many usernames or codes.
function limiter(message: string) {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(rateLimited(message)),
  });
}

function assertPasswordOk(password: string, username: string) {
  const problem = passwordProblem(password, username);
  if (problem) throw badRequest(problem);
}

export function authRouter(deps: AuthRouterDeps): Router {
  const { db, env, sessions, throttle, audit } = deps;
  const users = new UserRepository(db);
  const invitations = new InvitationRepository(db);
  const accounts = new AccountService(db);
  const directory = new WorkspaceDirectory(db);
  // Each password check holds about 128 MB: at most 2 at once, 40 waiting.
  const gate = new Gate(2, 40);
  // Unknown usernames are checked against this, so a wrong username takes as long as a wrong password.
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () => {
    dummyHash ??= hashPassword(randomBytes(18).toString('base64url'));
    return dummyHash;
  };
  // Once an account exists the instance is set up for good; skip the count after that.
  let setUp = false;
  const isSetUp = async () => {
    setUp ||= (await users.count()) > 0;
    return setUp;
  };

  const loginLimiter = limiter('Too many sign-in attempts. Wait a few minutes and try again.');
  const linkLimiter = limiter('Too many attempts. Wait a few minutes and try again.');

  const cookieOptions = (req: Request): CookieOptions => ({
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure:
      env.RUNVEY_SECURE_COOKIES === 'auto' ? req.secure : env.RUNVEY_SECURE_COOKIES === 'true',
  });
  const clientOf = (req: Request) => {
    const client: { ip?: string; userAgent?: string } = {};
    if (req.ip) client.ip = req.ip;
    const agent = req.headers['user-agent'];
    if (agent) client.userAgent = agent;
    return client;
  };
  const event = (req: Request, type: string, extra: { actorId?: string; targetId?: string } = {}) =>
    audit.record({ type, at: new Date(), ...extra, ...(req.ip ? { ip: req.ip } : {}) });

  // Replaces whatever session the browser had (no session fixation) with a new one.
  async function signIn(req: Request, res: Response, user: UserRow) {
    await sessions.end(readCookie(req, SESSION_COOKIE));
    const { token } = await sessions.create(user.id, clientOf(req));
    res.cookie(SESSION_COOKIE, token, {
      ...cookieOptions(req),
      maxAge: env.RUNVEY_SESSION_MAX_DAYS * 86_400_000,
    });
  }

  async function checkPassword(password: string, stored: string | undefined) {
    try {
      return await gate.run(async () => verifyPassword(password, stored ?? (await getDummyHash())));
    } catch (err) {
      if (err instanceof GateBusyError)
        throw unavailable('Sign-in is busy. Try again in a few seconds.');
      throw err;
    }
  }

  function lockedMessage(ms: number) {
    const minutes = Math.ceil(ms / 60_000);
    return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }

  async function usableInvitation(token: string): Promise<InvitationRow> {
    if (!INVITATION_TOKEN_RE.test(token)) throw notFound('This invitation link is not valid.');
    const invitation = await invitations.findByTokenHash(sessionKeyOf(token));
    if (!invitation) throw notFound('This invitation link is not valid.');
    if (invitation.acceptedAt) throw gone('This invitation has already been used.');
    if (invitation.expiresAt.getTime() <= Date.now()) {
      throw gone('This invitation has expired. Ask a Runvey admin for a new link.');
    }
    return invitation;
  }

  const router = Router();

  router.get('/auth/state', async (_req, res) => {
    const auth = signedIn(res);
    let body: AuthState;
    if (auth) body = { state: 'signed-in', user: toAuthUser(auth.user) };
    else body = (await isSetUp()) ? { state: 'login' } : { state: 'setup' };
    res.json(body);
  });

  router.post('/auth/setup', linkLimiter, async (req, res) => {
    const input = parseBody(SetupRequest, req.body);
    const code = deps.setupCode;
    if (!code || (await isSetUp())) throw conflict('Runvey is already set up.');
    if (!code.matches(input.setupCode)) {
      throw forbidden('That setup code is wrong. Find the current code in the server log.');
    }
    assertPasswordOk(input.password, input.username);
    const user = await accounts.createFirstOwner({
      username: input.username,
      displayName: input.displayName,
      passwordHash: await hashPassword(input.password),
    });
    if (!user) throw conflict('Runvey is already set up.');
    code.consume();
    setUp = true;
    await signIn(req, res, user);
    event(req, 'auth.setup', { actorId: user.id });
    const body: SignedInResponse = { user: toAuthUser(user) };
    res.status(201).json(body);
  });

  router.post('/auth/login', loginLimiter, async (req, res) => {
    const input = parseBody(LoginRequest, req.body);
    if (!(await isSetUp())) throw conflict('Runvey is not set up yet.');
    const key = throttle.key(input.login, req.ip ?? '');
    const wait = throttle.lockRemainingMs(key);
    if (wait > 0) throw rateLimited(lockedMessage(wait));

    const user = await users.findByLogin(input.login);
    const active = user?.status === 'active' ? user : undefined;
    const ok = await checkPassword(input.password, active?.passwordHash);
    if (!ok || !active) {
      throttle.recordFailure(key);
      event(req, 'auth.login_failed', user ? { targetId: user.id } : {});
      throw unauthenticated(WRONG_CREDENTIALS);
    }
    throttle.clearFailures(key);
    await signIn(req, res, active);
    await users.recordLogin(active.id, new Date());
    event(req, 'auth.login', { actorId: active.id });
    const body: SignedInResponse = { user: toAuthUser(active) };
    res.json(body);
  });

  router.post('/auth/logout', async (req, res) => {
    const auth = signedIn(res);
    await sessions.end(readCookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    if (auth) event(req, 'auth.logout', { actorId: auth.user.id });
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  router.post('/auth/password', async (req, res) => {
    const auth = requireSignedIn(res);
    const input = parseBody(ChangePasswordRequest, req.body);
    const key = throttle.key(auth.user.username, req.ip ?? '');
    const wait = throttle.lockRemainingMs(key);
    if (wait > 0) throw rateLimited(lockedMessage(wait));
    if (!(await checkPassword(input.current, auth.user.passwordHash))) {
      throttle.recordFailure(key);
      throw badRequest('Your current password is wrong.');
    }
    throttle.clearFailures(key);
    assertPasswordOk(input.next, auth.user.username);
    await users.setPasswordHash(auth.user.id, await hashPassword(input.next));
    // Anyone who learned the old password is signed out everywhere else.
    await sessions.endOthers(auth.user.id, auth.sessionKey);
    event(req, 'auth.password_changed', { actorId: auth.user.id });
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  router.get('/auth/sessions', async (_req, res) => {
    const auth = requireSignedIn(res);
    const body: SessionList = {
      sessions: (await sessions.list(auth.user.id)).map((s) => ({
        id: s.publicId,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
        ip: s.ip,
        userAgent: s.userAgent,
        current: s.publicId === auth.sessionId,
      })),
    };
    res.json(body);
  });

  router.delete('/auth/sessions/:id', async (req, res) => {
    const auth = requireSignedIn(res);
    const ended = await sessions.endByPublicId(auth.user.id, req.params.id);
    if (!ended) throw notFound('No such session.');
    if (ended === auth.sessionKey) res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    event(req, 'auth.session_revoked', { actorId: auth.user.id });
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  // POST, so the token never appears in a URL (logs, history, Referer).
  router.post('/invitations/preview', linkLimiter, async (req, res) => {
    const { token } = parseBody(InvitationPreviewRequest, req.body);
    const invitation = await usableInvitation(token);
    const workspace = invitation.workspaceId
      ? await directory.findById(invitation.workspaceId)
      : undefined;
    const body: InvitationInfo = {
      email: invitation.email,
      workspaceName: workspace?.name ?? null,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    };
    res.json(body);
  });

  router.post('/invitations/accept', linkLimiter, async (req, res) => {
    const input = parseBody(AcceptInvitationRequest, req.body);
    const invitation = await usableInvitation(input.token);
    assertPasswordOk(input.password, input.username);
    if (await users.findByLogin(input.username)) throw conflict('That username is taken.');
    if (invitation.email && (await users.findByLogin(invitation.email))) {
      throw conflict('An account with this email already exists. Sign in instead.');
    }
    const passwordHash = await hashPassword(input.password);
    let user: UserRow;
    try {
      user = await accounts.acceptInvitation(invitation, {
        username: input.username,
        displayName: input.displayName,
        email: invitation.email,
        passwordHash,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('That username is taken.');
      throw err;
    }
    await signIn(req, res, user);
    event(req, 'auth.invitation_accepted', { actorId: user.id, targetId: invitation.id });
    const body: SignedInResponse = { user: toAuthUser(user) };
    res.status(201).json(body);
  });

  return router;
}
