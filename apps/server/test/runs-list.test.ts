import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../src/context/request-context.ts';
import {
  type NewRunValues,
  RunRepository,
  type RunRow,
} from '../src/repositories/run-repository.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner, workspacesOf } from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('runs list', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let ws: string;
  const rows: Record<string, RunRow> = {};

  const add = async (
    key: string,
    values: Partial<NewRunValues> & Pick<NewRunValues, 'refName' | 'status'>,
    durationMs: number | null,
  ) => {
    const repo = new RunRepository(t.db.db);
    rows[key] = await runInWorkspace(
      { workspaceId: ws, role: 'owner', actor: { kind: 'system', name: 't' } },
      async () => {
        const row = await repo.create({
          kind: 'test-case',
          refId: `ref-${key}`,
          runNumber: 1,
          environment: null,
          environmentSource: 'none',
          parentRunId: null,
          startedBy: null,
          ...values,
        });
        return (await repo.setStatus(row.id, { durationMs, finishedAt: new Date() })) as RunRow;
      },
    );
    await sleep(5);
  };
  const ids = async (query = '') =>
    ((await owner.get(`/api/runs${query}`).expect(200)).body.runs as { id: string }[]).map(
      (r) => r.id,
    );

  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
    ws = (await workspacesOf(owner)).personal.id;
    await add(
      'login',
      {
        refName: 'Login works',
        refId: 'tc-login',
        status: 'passed',
        environment: { id: 'e1', name: 'Staging', protected: false },
      },
      100,
    );
    await add(
      'checkout',
      {
        kind: 'workflow',
        refName: 'Checkout flow',
        status: 'failed',
        environment: { id: 'e2', name: 'Production', protected: true },
        failure: { stepIndex: 2, stepName: 'Pay', message: 'expected 200, got 500' },
      },
      300,
    );
    await add('nightly', { kind: 'suite', refName: 'Nightly', status: 'error' }, null);
    await add(
      'member',
      {
        refName: 'Login works',
        refId: 'tc-login',
        status: 'failed',
        parentRunId: rows.nightly?.id ?? null,
      },
      50,
    );
  });
  afterEach(() => t.db.close());

  const id = (key: string) => rows[key]?.id;

  it('filters, search and sorting', async () => {
    expect(await ids()).toEqual([id('nightly'), id('checkout'), id('login')]);
    expect(await ids('?kind=workflow')).toEqual([id('checkout')]);
    expect(await ids('?status=failed,error')).toEqual([id('nightly'), id('checkout')]);
    expect(await ids('?environmentId=e2')).toEqual([id('checkout')]);
    expect(await ids('?q=CHECKOUT')).toEqual([id('checkout')]);
    expect(await ids('?q=staging')).toEqual([id('login')]);
    expect(await ids('?q=got%20500')).toEqual([id('checkout')]);
    expect(await ids(`?q=${id('login')?.slice(0, 8)}`)).toEqual([id('login')]);
    expect(await ids('?q=100%25')).toEqual([]);
    expect(await ids('?sort=name&order=asc')).toEqual([id('checkout'), id('login'), id('nightly')]);
    expect(await ids('?sort=duration&order=desc')).toEqual([
      id('checkout'),
      id('login'),
      id('nightly'),
    ]);
    expect(await ids('?sort=when&order=asc')).toEqual([id('login'), id('checkout'), id('nightly')]);
    const page = (await owner.get('/api/runs?pageSize=2&page=2').expect(200)).body;
    expect(page.total).toBe(3);
    expect(page.runs.map((r: { id: string }) => r.id)).toEqual([id('login')]);
    await owner.get('/api/runs?status=bogus').expect(400);
  });

  it('filters by where a run came from', async () => {
    await add(
      'scheduled',
      {
        refName: 'Login works',
        status: 'passed',
        trigger: 'schedule',
        triggerRefId: 'sch-1',
        triggerName: 'Nightly smoke',
      },
      80,
    );
    await add(
      'other-schedule',
      {
        refName: 'Login works',
        status: 'passed',
        trigger: 'schedule',
        triggerRefId: 'sch-2',
        triggerName: 'Hourly',
      },
      80,
    );
    await add(
      'ci',
      {
        refName: 'Login works',
        status: 'passed',
        trigger: 'ci',
        triggerRefId: 'tok-1',
        triggerName: 'Pipeline',
      },
      80,
    );
    expect(await ids('?trigger=schedule')).toEqual([id('other-schedule'), id('scheduled')]);
    expect(await ids('?trigger=schedule&triggerRefId=sch-1')).toEqual([id('scheduled')]);
    expect(await ids('?trigger=ci')).toEqual([id('ci')]);
    expect(await ids('?trigger=manual')).toEqual([id('nightly'), id('checkout'), id('login')]);
    await owner.get('/api/runs?trigger=cron').expect(400);
    const list = (await owner.get('/api/runs?trigger=manual').expect(200)).body.runs;
    expect(list[0].trigger).toEqual({ type: 'manual', refId: null, name: null });
    const scheduled = (await owner.get('/api/runs?triggerRefId=sch-1').expect(200)).body.runs;
    expect(scheduled[0].trigger).toEqual({
      type: 'schedule',
      refId: 'sch-1',
      name: 'Nightly smoke',
    });
  });

  it('suite children are grouped under their suite', async () => {
    expect(await ids()).not.toContain(id('member'));
    expect(await ids('?q=login')).toEqual([id('login')]);
    // Asking for one test's runs shows them all, member runs included.
    expect(await ids('?refId=tc-login')).toEqual([id('member'), id('login')]);
    const suite = (await owner.get(`/api/runs/${id('nightly')}`).expect(200)).body;
    expect(suite.children.map((c: { id: string }) => c.id)).toEqual([id('member')]);
  });
});
