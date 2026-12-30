import type { RequestSpec } from '@runvey/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asSystem, runInWorkspace } from '../../src/context/request-context.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { apiDefinitions, apiSources, workspaces } from '../../src/db/schema/index.ts';
import { LibraryRepository } from '../../src/repositories/library-repository.ts';
import { type NewRunValues, RunRepository } from '../../src/repositories/run-repository.ts';
import {
  SuiteRepository,
  TestCaseRepository,
  WorkflowRepository,
} from '../../src/repositories/test-repositories.ts';
import { createTestDb } from '../support/db.ts';

let h: DbHandle;
const WS_A = crypto.randomUUID();
const WS_B = crypto.randomUUID();
const API_1 = crypto.randomUUID();
const API_2 = crypto.randomUUID();

const inWs = <R>(workspaceId: string, fn: () => Promise<R>) =>
  runInWorkspace({ workspaceId, role: 'owner', actor: { kind: 'system', name: 'test' } }, fn);

const request: RequestSpec = {
  method: 'GET',
  url: '/pets',
  pathParams: {},
  query: {},
  headers: {},
};
const caseValues = (name: string, apiId: string | null = null) => ({
  name,
  description: '',
  tags: [],
  apiId,
  environmentId: null,
  request,
  assertions: [{ type: 'status' as const, op: 'equals' as const, expected: 200 }],
});
const run = (refId: string, n: number, extra: Partial<NewRunValues> = {}): NewRunValues => ({
  kind: 'test-case',
  refId,
  refName: `test ${refId}`,
  runNumber: n,
  status: 'passed',
  environment: null,
  environmentSource: 'none',
  parentRunId: null,
  startedBy: null,
  ...extra,
});

beforeAll(async () => {
  h = await createTestDb();
  await h.db.insert(workspaces).values([
    { id: WS_A, name: 'A', kind: 'team' },
    { id: WS_B, name: 'B', kind: 'team' },
  ]);
  const sourceId = crypto.randomUUID();
  await h.db.insert(apiSources).values({
    id: sourceId,
    workspaceId: WS_A,
    name: 'Pets',
    type: 'openapi',
    origin: 'paste',
    specVersion: 'OpenAPI 3.1',
    rawHash: 'x',
  });
  await h.db.insert(apiDefinitions).values(
    [API_1, API_2].map((id, i) => ({
      id,
      workspaceId: WS_A,
      sourceId,
      tag: 'pets',
      method: 'GET' as const,
      path: `/pets/${i}`,
      specFingerprint: `GET:/pets/${i}`,
    })),
  );
});
afterAll(async () => h?.close());

describe('test and run repositories', () => {
  it('run numbers count per test and survive pruning', async () => {
    await inWs(WS_A, async () => {
      const runs = new RunRepository(h.db);
      const a = crypto.randomUUID();
      const b = crypto.randomUUID();
      expect(await runs.nextRunNumber(a)).toBe(1);
      expect(await runs.nextRunNumber(a)).toBe(2);
      expect(await runs.nextRunNumber(b)).toBe(1);
      await runs.create(run(a, 1));
      await runs.create(run(a, 2));
      await runs.prune(0);
      expect(await runs.nextRunNumber(a)).toBe(3);
    });
    // another workspace counts on its own
    await inWs(WS_B, async () => {
      expect(await new RunRepository(h.db).nextRunNumber(crypto.randomUUID())).toBe(1);
    });
  });

  it('a stale expectedUpdatedAt changes nothing', async () => {
    await inWs(WS_A, async () => {
      const repo = new TestCaseRepository(h.db);
      const row = await repo.create(caseValues('Before'), null);
      const stale = new Date(row.updatedAt.getTime() - 60_000);
      expect(await repo.change(row.id, { name: 'After' }, stale)).toBeUndefined();
      expect((await repo.get(row.id))?.name).toBe('Before');
      const ok = await repo.change(row.id, { name: 'After' }, row.updatedAt);
      expect(ok?.name).toBe('After');
    });
  });

  it('usage finds test cases and workflow steps that use an endpoint', async () => {
    await inWs(WS_A, async () => {
      const tc = await new TestCaseRepository(h.db).create(caseValues('Uses 1', API_1), null);
      const wf = await new WorkflowRepository(h.db).create(
        {
          name: 'Flow uses 2',
          description: '',
          tags: [],
          environmentId: null,
          variables: [],
          steps: [
            {
              id: 's1',
              name: 'Get',
              type: 'api',
              enabled: true,
              continueOnFailure: false,
              apiId: API_2,
              request,
              assertions: [],
              extracts: [],
              poll: null,
            },
          ],
        },
        null,
      );
      const usage = await new LibraryRepository(h.db).usage([API_1, API_2]);
      expect(usage.get(API_1)).toEqual([{ id: tc.id, name: 'Uses 1', kind: 'test-case' }]);
      expect(usage.get(API_2)).toEqual([{ id: wf.id, name: 'Flow uses 2', kind: 'workflow' }]);
    });
  });

  it('pruning keeps the newest N top-level runs and their children', async () => {
    await inWs(WS_B, async () => {
      const runs = new RunRepository(h.db);
      const ref = crypto.randomUUID();
      const old = await runs.create(run(ref, 1));
      const parent = await runs.create(run(ref, 2, { kind: 'suite' }));
      const child = await runs.create(run(crypto.randomUUID(), 1, { parentRunId: parent.id }));
      const active = await runs.create(run(ref, 3, { status: 'running' }));
      await runs.putStep(child.id, 0, { name: 'x' });
      // keeps the newest finished top-level run (the suite) and never prunes active runs
      await runs.prune(1);
      expect(await runs.get(old.id)).toBeUndefined();
      const kept = await runs.get(parent.id);
      expect(kept?.children.map((c) => c.id)).toEqual([child.id]);
      expect((await runs.get(child.id))?.steps).toEqual([{ name: 'x' }]);
      expect(await runs.get(active.id)).toBeDefined();
    });
  });

  it('markInterrupted ends queued and running runs', async () => {
    const ids: Record<string, string> = {};
    await inWs(WS_A, async () => {
      const runs = new RunRepository(h.db);
      ids.queued = (await runs.create(run(crypto.randomUUID(), 1, { status: 'queued' }))).id;
      ids.done = (await runs.create(run(crypto.randomUUID(), 1, { status: 'passed' }))).id;
    });
    await inWs(WS_B, async () => {
      const runs = new RunRepository(h.db);
      ids.running = (await runs.create(run(crypto.randomUUID(), 1, { status: 'running' }))).id;
    });
    // only with access to every workspace
    await expect(inWs(WS_A, () => new RunRepository(h.db).markInterrupted())).rejects.toThrow();
    const n = await asSystem('test: restart', () => new RunRepository(h.db).markInterrupted());
    expect(n).toBeGreaterThanOrEqual(2);
    await inWs(WS_A, async () => {
      const runs = new RunRepository(h.db);
      const q = await runs.get(ids.queued as string);
      expect(q?.status).toBe('error');
      expect(q?.failure?.message).toBe('Runvey restarted during this run.');
      expect(q?.finishedAt).toBeInstanceOf(Date);
      expect((await runs.get(ids.done as string))?.status).toBe('passed');
    });
    await inWs(WS_B, async () => {
      expect((await new RunRepository(h.db).get(ids.running as string))?.status).toBe('error');
    });
  });

  it("another workspace's test is not found", async () => {
    const id = await inWs(WS_A, async () => {
      const s = await new SuiteRepository(h.db).create(
        { name: 'Smoke', description: '', members: [] },
        null,
      );
      return s.id;
    });
    await inWs(WS_B, async () => {
      expect(await new SuiteRepository(h.db).get(id)).toBeUndefined();
      expect(await new SuiteRepository(h.db).delete(id)).toBe(false);
      const page = await new LibraryRepository(h.db).page({ page: 1, pageSize: 50 });
      expect(page.rows.find((r) => r.id === id)).toBeUndefined();
    });
  });
});
