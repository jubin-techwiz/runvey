import type { RunStatus, TestKind, TestListQuery } from '@runvey/contracts';
import { type SQL, sql } from 'drizzle-orm';
import { type Db, rowsOf } from '../db/client.ts';
import {
  apiDefinitions,
  runs,
  schedules,
  suites,
  testCases,
  workflows,
} from '../db/schema/index.ts';
import { likeContains } from '../util/text.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type TestSummaryRow = {
  id: string;
  kind: TestKind;
  name: string;
  tags: string[];
  method: string | null;
  url: string | null;
  stepCount: number;
  memberCount: number;
  apiId: string | null;
  updatedAt: Date;
  lastRun: { id: string; status: RunStatus; finishedAt: Date | null } | null;
};

type Raw = {
  id: string;
  kind: TestKind;
  name: string;
  tags: string[];
  method: string | null;
  url: string | null;
  step_count: number | string;
  member_count: number | string;
  api_id: string | null;
  updated_at: Date | string;
  run_id: string | null;
  run_status: RunStatus | null;
  run_finished_at: Date | string | null;
};

const date = (v: Date | string) => (v instanceof Date ? v : new Date(v));

// Test cases, workflows and suites as one list (the Tests page), and who uses an endpoint.
// Reads across the three tables, always within the current workspace.
export class LibraryRepository extends WorkspaceRepository<typeof testCases> {
  constructor(db: Db) {
    super(db, testCases);
  }

  private union(query: Pick<TestListQuery, 'kind' | 'q' | 'apiId'>): SQL {
    const ws = this.workspaceId();
    const nameLike = query.q ? sql` and name ilike ${likeContains(query.q)}` : sql``;
    const usesApi = (fragment: SQL) => (query.apiId ? sql` and ${fragment}` : sql``);
    const apiStep = query.apiId ? JSON.stringify([{ apiId: query.apiId }]) : '[]';
    const branches: SQL[] = [];
    if (!query.kind || query.kind === 'test-case') {
      branches.push(sql`select id, 'test-case' as kind, name, tags, ${testCases.request}->>'method' as method,
        ${testCases.request}->>'url' as url, 0 as step_count, 0 as member_count, api_id, updated_at
        from ${testCases} where workspace_id = ${ws}${nameLike}${usesApi(sql`api_id = ${query.apiId ?? ''}`)}`);
    }
    if (!query.kind || query.kind === 'workflow') {
      branches.push(sql`select id, 'workflow' as kind, name, tags, null as method, null as url,
        jsonb_array_length(steps) as step_count, 0 as member_count, null as api_id, updated_at
        from ${workflows} where workspace_id = ${ws}${nameLike}${usesApi(sql`steps @> ${apiStep}::jsonb`)}`);
    }
    // Suites don't refer to endpoints, so an endpoint filter leaves them out.
    if ((!query.kind || query.kind === 'suite') && !query.apiId) {
      branches.push(sql`select id, 'suite' as kind, name, '{}'::text[] as tags, null as method, null as url,
        0 as step_count, jsonb_array_length(members) as member_count, null as api_id, updated_at
        from ${suites} where workspace_id = ${ws}${nameLike}`);
    }
    if (branches.length === 0) return sql`select null::text as id where false`;
    return sql.join(branches, sql` union all `);
  }

  async page(query: TestListQuery): Promise<{ rows: TestSummaryRow[]; total: number }> {
    const ws = this.workspaceId();
    const lib = this.union(query);
    const [counted] = await rowsOf<{ n: number | string }>(
      this.db,
      sql`select count(*) as n from (${lib}) lib`,
    );
    const total = Number(counted?.n ?? 0);
    if (total === 0) return { rows: [], total };
    const raw = await rowsOf<Raw>(
      this.db,
      sql`select lib.*, r.id as run_id, r.status as run_status, r.finished_at as run_finished_at
        from (${lib}) lib
        left join lateral (
          select id, status, finished_at from ${runs}
          where workspace_id = ${ws} and ref_id = lib.id
          order by created_at desc limit 1
        ) r on true
        order by lib.updated_at desc, lib.id
        limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`,
    );
    return {
      total,
      rows: raw.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        tags: r.tags ?? [],
        method: r.method,
        url: r.url,
        stepCount: Number(r.step_count),
        memberCount: Number(r.member_count),
        apiId: r.api_id,
        updatedAt: date(r.updated_at),
        lastRun:
          r.run_id && r.run_status
            ? {
                id: r.run_id,
                status: r.run_status,
                finishedAt: r.run_finished_at ? date(r.run_finished_at) : null,
              }
            : null,
      })),
    };
  }

  // For each endpoint, the test cases made from it and the workflows with a step that calls it.
  async usage(
    apiIds: string[],
  ): Promise<Map<string, { id: string; name: string; kind: TestKind }[]>> {
    const out = new Map<string, { id: string; name: string; kind: TestKind }[]>();
    if (apiIds.length === 0) return out;
    const ws = this.workspaceId();
    const ids = sql.join(
      apiIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const fragments = sql.join(
      apiIds.map((id) => sql`${JSON.stringify([{ apiId: id }])}::jsonb`),
      sql`, `,
    );
    const rows = await rowsOf<{ api_id: string; id: string; name: string; kind: TestKind }>(
      this.db,
      sql`select api_id, id, name, 'test-case' as kind from ${testCases}
          where workspace_id = ${ws} and api_id in (${ids})
        union
        select s->>'apiId' as api_id, w.id, w.name, 'workflow' as kind
          from ${workflows} w, jsonb_array_elements(w.steps) s
          where w.workspace_id = ${ws} and w.steps @> any (array[${fragments}])
            and s->>'apiId' in (${ids})
        order by name, id`,
    );
    for (const r of rows) {
      const list = out.get(r.api_id) ?? [];
      list.push({ id: r.id, name: r.name, kind: r.kind });
      out.set(r.api_id, list);
    }
    return out;
  }

  // What the workspace has yet: Home's getting-started checklist.
  async checklist(): Promise<{
    hasApi: boolean;
    hasTest: boolean;
    hasRun: boolean;
    hasSchedule: boolean;
  }> {
    const ws = this.workspaceId();
    const any = (
      table:
        | typeof apiDefinitions
        | typeof testCases
        | typeof workflows
        | typeof suites
        | typeof runs
        | typeof schedules,
    ) => sql`exists (select 1 from ${table} where workspace_id = ${ws})`;
    const [row] = await rowsOf<{
      has_api: boolean;
      has_test: boolean;
      has_run: boolean;
      has_schedule: boolean;
    }>(
      this.db,
      sql`select ${any(apiDefinitions)} as has_api,
        (${any(testCases)} or ${any(workflows)} or ${any(suites)}) as has_test,
        ${any(runs)} as has_run,
        ${any(schedules)} as has_schedule`,
    );
    return {
      hasApi: !!row?.has_api,
      hasTest: !!row?.has_test,
      hasRun: !!row?.has_run,
      hasSchedule: !!row?.has_schedule,
    };
  }
}
