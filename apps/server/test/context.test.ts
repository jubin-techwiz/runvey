import { eq, sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asSystem,
  currentWorkspaceId,
  MissingContextError,
  requireWorkspace,
  runInWorkspace,
} from '../src/context/request-context.ts';
import type { DbHandle } from '../src/db/client.ts';
import { WorkspaceRepository } from '../src/repositories/workspace-repository.ts';
import { createTestDb } from './support/db.ts';

// A table that exists only in this test, to exercise the base repository.
const probe = pgTable('probe', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
});

class ProbeRepository extends WorkspaceRepository<typeof probe> {
  findByName(name: string) {
    return this.db
      .select()
      .from(probe)
      .where(this.scope(eq(probe.name, name)));
  }
}

const inA = <R>(fn: () => R) =>
  runInWorkspace(
    {
      workspaceId: 'ws-a',
      userId: 'u1',
      role: 'editor',
      actor: { kind: 'user', userId: 'u1', name: 'Ann' },
    },
    fn,
  );
const inB = <R>(fn: () => R) =>
  runInWorkspace(
    {
      workspaceId: 'ws-b',
      userId: 'u2',
      role: 'editor',
      actor: { kind: 'user', userId: 'u2', name: 'Bo' },
    },
    fn,
  );

describe('request context', () => {
  it('requireWorkspace throws outside a workspace', () => {
    expect(() => requireWorkspace('Probe')).toThrow(MissingContextError);
    expect(() => asSystem('test', () => requireWorkspace('Probe'))).toThrow(MissingContextError);
  });

  it('context follows awaits', async () => {
    const id = await inA(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return currentWorkspaceId();
    });
    expect(id).toBe('ws-a');
  });
});

describe('workspace repository', () => {
  let handle: DbHandle;
  let repo: ProbeRepository;
  beforeAll(async () => {
    handle = await createTestDb();
    await handle.db.execute(
      sql`create table probe (id text primary key, workspace_id text not null, name text not null)`,
    );
    repo = new ProbeRepository(handle.db, probe);
  });
  afterAll(async () => {
    await handle.close();
  });

  it('repository without context throws MissingContextError', async () => {
    await expect(repo.findAll()).rejects.toThrow(MissingContextError);
    await expect(repo.insert({ id: 'x', name: 'x' })).rejects.toThrow(MissingContextError);
  });

  it('repository reads only its workspace', async () => {
    await inA(() => repo.insert({ id: 'a1', name: 'shared' }));
    await inB(() => repo.insert({ id: 'b1', name: 'shared' }));
    const rowsA = await inA(() => repo.findAll());
    expect(rowsA.map((r) => r.id)).toEqual(['a1']);
    expect((await inA(() => repo.findByName('shared'))).map((r) => r.id)).toEqual(['a1']);
    expect(await inA(() => repo.findById('b1'))).toBeUndefined();
  });

  it('insert stamps the workspace from context', async () => {
    const row = await inB(() => repo.insert({ id: 'b2', name: 'n' }));
    expect(row.workspaceId).toBe('ws-b');
  });

  it("update of another workspace's id changes nothing and returns undefined", async () => {
    expect(await inA(() => repo.update('b1', { name: 'hijacked' }))).toBeUndefined();
    expect((await inB(() => repo.findById('b1')))?.name).toBe('shared');
  });

  it("delete of another workspace's id deletes nothing", async () => {
    expect(await inA(() => repo.delete('b1'))).toBe(false);
    expect(await inB(() => repo.findById('b1'))).toBeDefined();
    expect(await inB(() => repo.delete('b1'))).toBe(true);
  });
});
