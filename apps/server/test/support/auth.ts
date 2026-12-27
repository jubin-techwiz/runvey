import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.ts';
import type { AuditEvent } from '../../src/auth/audit.ts';
import { SetupCode } from '../../src/auth/setup.ts';
import { loadEnv } from '../../src/config/env.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { createTestDb } from './db.ts';
import { testEnv } from './env.ts';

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
export async function makeAuthApp(envOverrides: Record<string, string> = {}): Promise<AuthTestApp> {
  const db = await createTestDb();
  const setupCode = SetupCode.generate();
  const events: AuditEvent[] = [];
  const env = Object.keys(envOverrides).length
    ? loadEnv({ LOG_LEVEL: 'fatal', DATABASE_URL: 'pglite:memory', ...envOverrides })
    : testEnv;
  const app = createApp(env, {
    db,
    setupCode,
    audit: { record: (e) => events.push(e) },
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

export function sessionCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'];
  const list: string[] = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list.find((c) => c.startsWith('runvey_sid='));
}
