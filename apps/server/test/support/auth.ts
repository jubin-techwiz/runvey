import type { Express, Router } from 'express';
import request from 'supertest';
import { type CreateAppOptions, createApp } from '../../src/app.ts';
import type { AuditEvent } from '../../src/auth/audit.ts';
import type { Level } from '../../src/auth/permissions.ts';
import { SetupCode } from '../../src/auth/setup.ts';
import { loadEnv } from '../../src/config/env.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { createTestDb } from './db.ts';
import { testEnv } from './env.ts';
import { testKeyring } from './keyring.ts';

export const OWNER = {
  username: 'owner',
  displayName: 'Olive Owner',
  password: 'correct horse battery',
};

export type AuthTestApp = {
  app: Express;
  db: DbHandle;
  setupCode: SetupCode;
  events: AuditEvent[];
};

// A fresh database and app with a known setup code; audit events are collected for assertions.
export async function makeAuthApp(
  envOverrides: Record<string, string> = {},
  extend?: (api: Router) => void,
  extraRouteLevels?: Record<string, Level>,
  appOptions: Partial<CreateAppOptions> = {},
): Promise<AuthTestApp> {
  const db = await createTestDb();
  const setupCode = SetupCode.generate();
  const events: AuditEvent[] = [];
  const env = Object.keys(envOverrides).length
    ? loadEnv({ LOG_LEVEL: 'fatal', DATABASE_URL: 'pglite:memory', ...envOverrides })
    : testEnv;
  const app = createApp(env, {
    db,
    keyring: testKeyring,
    setupCode,
    audit: { record: (e) => events.push(e) },
    ...(extend ? { extend } : {}),
    ...(extraRouteLevels ? { extraRouteLevels } : {}),
    ...appOptions,
  });
  return { app, db, setupCode, events };
}

// Runs first-run setup and returns an agent signed in as the owner.
export async function setUpOwner(t: AuthTestApp) {
  const agent = request.agent(t.app);
  const res = await agent
    .post('/api/auth/setup')
    .send({ setupCode: t.setupCode.value, ...OWNER })
    .expect(201);
  return { agent, user: res.body.user as { id: string } };
}

export type Person = { agent: ReturnType<typeof request.agent>; user: { id: string } };

// The signed-in owner's workspaces, by kind.
export async function workspacesOf(agent: ReturnType<typeof request.agent>) {
  const res = await agent.get('/api/workspaces').expect(200);
  const list = res.body.workspaces as Array<{
    id: string;
    kind: string;
    name: string;
    role: string;
  }>;
  const personal = list.find((w) => w.kind === 'personal');
  if (!personal) throw new Error('no personal workspace');
  return { list, personal };
}

// Creates an account through an invitation made by `inviter` (an instance admin) and signs it in.
// With `workspaceId`, the invitation also adds them to that workspace with `role`.
export async function invitePerson(
  t: AuthTestApp,
  inviter: ReturnType<typeof request.agent>,
  username: string,
  opts: { workspaceId?: string; role?: string } = {},
): Promise<Person> {
  const workspaceId = opts.workspaceId ?? (await workspacesOf(inviter)).personal.id;
  const created = await inviter
    .post(`/api/workspaces/${workspaceId}/invitations`)
    .send({ role: opts.role ?? 'viewer' });
  if (created.status !== 201)
    throw new Error(`invitation failed: ${created.status} ${JSON.stringify(created.body)}`);
  const token = new URL(created.body.link).hash.replace('#token=', '');
  const agent = request.agent(t.app);
  const res = await agent
    .post('/api/invitations/accept')
    .send({ token, username, displayName: username, password: 'a sturdy long passphrase' })
    .expect(201);
  return { agent, user: res.body.user };
}

export function sessionCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'];
  const list: string[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list.find((c) => c.startsWith('runvey_sid='));
}
