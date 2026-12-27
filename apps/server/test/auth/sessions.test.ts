import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../../src/auth/sessions.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { selectRows } from '../../src/db/client.ts';
import { SessionRepository } from '../../src/repositories/session-repository.ts';
import { UserRepository } from '../../src/repositories/user-repository.ts';
import { createTestDb } from '../support/db.ts';

const MINUTE = 60_000;

describe('SessionService', () => {
  let db: DbHandle;
  let users: UserRepository;
  let now: number;
  let service: SessionService;
  let userId: string;

  beforeEach(async () => {
    db = await createTestDb();
    users = new UserRepository(db.db);
    now = Date.parse('2026-12-27T10:00:00Z');
    service = new SessionService(new SessionRepository(db.db), {
      idleMs: 720 * MINUTE,
      maxMs: 7 * 24 * 60 * MINUTE,
      now: () => now,
    });
    const user = await users.insert({
      username: 'olive',
      displayName: 'Olive',
      passwordHash: 'x',
      instanceRole: 'owner',
    });
    userId = user.id;
  });
  afterEach(() => db.close());

  it('session token is stored hashed', async () => {
    const { token } = await service.create(userId, { ip: '10.0.0.1', userAgent: 'test' });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = await selectRows<{ id: string }>(db, sql`select id from sessions`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('finds a live session and its user', async () => {
    const { token } = await service.create(userId, {});
    const found = await service.lookup(token);
    expect(found?.user.username).toBe('olive');
    expect(found?.publicId).toMatch(/^[0-9a-f]{16}$/);
    expect(await service.lookup('not-a-token')).toBeUndefined();
    expect(await service.lookup(undefined)).toBeUndefined();
  });

  it('expires after being idle for the idle limit', async () => {
    const { token } = await service.create(userId, {});
    now += 719 * MINUTE;
    expect(await service.lookup(token)).toBeDefined(); // touches it
    now += 719 * MINUTE;
    expect(await service.lookup(token)).toBeDefined();
    now += 721 * MINUTE;
    expect(await service.lookup(token)).toBeUndefined();
  });

  it('expires after the maximum age even when active', async () => {
    const { token } = await service.create(userId, {});
    for (let day = 0; day < 7; day++) {
      now += 12 * 60 * MINUTE - MINUTE;
      expect(await service.lookup(token)).toBeDefined();
      now += 12 * 60 * MINUTE - MINUTE;
      await service.lookup(token);
    }
    now += 60 * MINUTE;
    expect(await service.lookup(token)).toBeUndefined();
  });

  it('stops working when the user is disabled', async () => {
    const { token } = await service.create(userId, {});
    await users.setStatus(userId, 'disabled');
    expect(await service.lookup(token)).toBeUndefined();
  });

  it('keeps at most 20 sessions per user, dropping the least recently used', async () => {
    const first = await service.create(userId, {});
    for (let i = 0; i < 20; i++) {
      now += MINUTE;
      await service.create(userId, {});
    }
    expect(await service.list(userId)).toHaveLength(20);
    expect(await service.lookup(first.token)).toBeUndefined();
  });

  it('ends every session but the one kept', async () => {
    const keep = await service.create(userId, {});
    const other = await service.create(userId, {});
    expect(await service.endOthers(userId, keep.key)).toBe(1);
    expect(await service.lookup(keep.token)).toBeDefined();
    expect(await service.lookup(other.token)).toBeUndefined();
  });

  it('sweeps expired sessions', async () => {
    await service.create(userId, {});
    now += 721 * MINUTE;
    expect(await service.sweep()).toBe(1);
  });
});
