import type {
  BulkDeletedTests,
  CreatedTests,
  CreateSuiteRequest,
  CreateTestCaseRequest,
  CreateWorkflowRequest,
  DeletedTest,
  EndpointUsage,
  RequestSpec,
  Suite,
  SuiteMember,
  TestCase,
  TestKind,
  TestList,
  TestListQuery,
  TestSummary,
  UpdateSuiteRequest,
  UpdateTestCaseRequest,
  UpdateWorkflowRequest,
  UsedBy,
  Workflow,
  WorkflowStep,
} from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { badRequest, notFound, preconditionFailed } from '../errors.ts';
import { DefinitionRepository, type DefinitionRow } from '../repositories/definition-repository.ts';
import { EnvironmentRepository } from '../repositories/environment-repository.ts';
import { LibraryRepository, type TestSummaryRow } from '../repositories/library-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import {
  SuiteRepository,
  type SuiteRow,
  TestCaseRepository,
  type TestCaseRow,
  WorkflowRepository,
  type WorkflowRow,
} from '../repositories/test-repositories.ts';
import type { Keyring } from '../security/encryption.ts';

type Stamped = { updatedAt: Date };

const NOT_FOUND = {
  'test-case': 'Test case not found',
  workflow: 'Workflow not found',
  suite: 'Suite not found',
};
const STALE =
  'Someone saved this test after you opened it. Reload it to see their changes, then make yours again.';
const UNKNOWN_ENVIRONMENT = 'Choose an environment from this workspace.';
const MAX_NAME = 200;

const iso = (d: Date) => d.toISOString();
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function toTestCase(row: TestCaseRow): TestCase {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags,
    apiId: row.apiId,
    environmentId: row.environmentId,
    request: row.request,
    assertions: row.assertions,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toWorkflow(row: WorkflowRow): Workflow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags,
    environmentId: row.environmentId,
    variables: row.variables,
    steps: row.steps,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function toSuite(row: SuiteRow): Suite {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    members: row.members,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function summaryOf(row: TestSummaryRow): TestSummary {
  const detail =
    row.kind === 'test-case'
      ? `${row.method ?? ''} ${row.url ?? ''}`.trim()
      : row.kind === 'workflow'
        ? plural(row.stepCount, 'step')
        : plural(row.memberCount, 'test');
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    tags: row.tags,
    detail,
    apiId: row.apiId,
    lastRun: row.lastRun
      ? {
          id: row.lastRun.id,
          status: row.lastRun.status,
          finishedAt: row.lastRun.finishedAt ? iso(row.lastRun.finishedAt) : null,
        }
      : null,
    updatedAt: iso(row.updatedAt),
  };
}

const summaryRow = (
  kind: TestKind,
  row: { id: string; name: string; updatedAt: Date } & Partial<
    Pick<TestCaseRow, 'tags' | 'apiId' | 'request'> &
      Pick<WorkflowRow, 'steps'> &
      Pick<SuiteRow, 'members'>
  >,
): TestSummaryRow => ({
  id: row.id,
  kind,
  name: row.name,
  tags: row.tags ?? [],
  method: row.request?.method ?? null,
  url: row.request?.url ?? null,
  stepCount: row.steps?.length ?? 0,
  memberCount: row.members?.length ?? 0,
  apiId: kind === 'test-case' ? (row.apiId ?? null) : null,
  updatedAt: row.updatedAt,
  lastRun: null,
});

// An example value as request text: strings as they are, anything else as JSON.
const exampleText = (v: unknown): string =>
  v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v);

// The request a new test case starts from (port of Stitch's bulkCreateTestCases): parameters from
// their examples, a blank Authorization left out so the environment's credentials still apply.
export function requestFromEndpoint(def: DefinitionRow): RequestSpec {
  const pathParams: Record<string, string> = {};
  const query: Record<string, string> = {};
  const headers: Record<string, string> = {};
  for (const p of def.parameters) {
    const value = exampleText(p.example);
    if (p.in === 'path') pathParams[p.name] = value;
    // An optional query parameter with no example would be sent empty (?limit=), so it's left out.
    else if (p.in === 'query' && (p.required || value !== '')) query[p.name] = value;
    else if (p.in === 'header' && (p.name.toLowerCase() !== 'authorization' || value)) {
      headers[p.name] = value;
    }
  }
  const hasContentType = Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
  if (def.requestBody?.contentType && !hasContentType) {
    headers['Content-Type'] = def.requestBody.contentType;
  }
  return { method: def.method, url: def.path, pathParams, query, headers };
}

// For re-import previews: the test cases and workflows that use each endpoint.
export async function endpointUsage(
  db: Db,
  apiIds: string[],
): Promise<(apiId: string) => EndpointUsage | undefined> {
  const usage = await new LibraryRepository(db).usage(apiIds);
  return (apiId) => {
    const list = usage.get(apiId);
    return list ? { tests: list.map(({ id, name }) => ({ id, name })) } : undefined;
  };
}

const copyName = (name: string) => {
  const suffix = ' (copy)';
  return name.length + suffix.length <= MAX_NAME
    ? `${name}${suffix}`
    : `${name.slice(0, MAX_NAME - suffix.length)}${suffix}`;
};

// Test cases, workflows and suites of the current workspace. They stay separate entities; the
// Tests page lists them together.
export class TestLibraryService {
  private readonly cases: TestCaseRepository;
  private readonly workflows: WorkflowRepository;
  private readonly suites: SuiteRepository;
  private readonly library: LibraryRepository;
  private readonly definitions: DefinitionRepository;
  private readonly environments: EnvironmentRepository;

  constructor(db: Db, keyring: Keyring) {
    this.cases = new TestCaseRepository(db);
    this.workflows = new WorkflowRepository(db);
    this.suites = new SuiteRepository(db);
    this.library = new LibraryRepository(db);
    this.definitions = new DefinitionRepository(db);
    this.environments = new EnvironmentRepository(db, new SecretCodec(keyring));
  }

  async list(query: TestListQuery): Promise<TestList> {
    const { rows, total } = await this.library.page(query);
    return { tests: rows.map(summaryOf), total };
  }

  // ---- test cases

  async getTestCase(id: string): Promise<TestCase> {
    return toTestCase(await this.require(this.cases, 'test-case', id));
  }

  async createTestCase(input: CreateTestCaseRequest, userId: string | null): Promise<TestCase> {
    await this.checkEnvironment(input.environmentId);
    await this.checkEndpoint(input.apiId);
    return toTestCase(await this.cases.create(input, userId));
  }

  async updateTestCase(id: string, input: UpdateTestCaseRequest): Promise<TestCase> {
    const { expectedUpdatedAt, ...patch } = input;
    const stored = await this.require(this.cases, 'test-case', id);
    const expected = this.expected(stored, expectedUpdatedAt);
    await this.checkEnvironment(patch.environmentId);
    await this.checkEndpoint(patch.apiId);
    return toTestCase(await this.changed(await this.cases.change(id, patch, expected)));
  }

  // ---- workflows

  async getWorkflow(id: string): Promise<Workflow> {
    return toWorkflow(await this.require(this.workflows, 'workflow', id));
  }

  async createWorkflow(input: CreateWorkflowRequest, userId: string | null): Promise<Workflow> {
    await this.checkEnvironment(input.environmentId);
    await this.checkSteps(input.steps);
    return toWorkflow(await this.workflows.create(input, userId));
  }

  async updateWorkflow(id: string, input: UpdateWorkflowRequest): Promise<Workflow> {
    const { expectedUpdatedAt, ...patch } = input;
    const stored = await this.require(this.workflows, 'workflow', id);
    const expected = this.expected(stored, expectedUpdatedAt);
    await this.checkEnvironment(patch.environmentId);
    if (patch.steps) await this.checkSteps(patch.steps, id, stored.steps);
    return toWorkflow(await this.changed(await this.workflows.change(id, patch, expected)));
  }

  // ---- suites

  async getSuite(id: string): Promise<Suite> {
    return toSuite(await this.require(this.suites, 'suite', id));
  }

  async createSuite(input: CreateSuiteRequest, userId: string | null): Promise<Suite> {
    await this.checkMembers(input.members);
    return toSuite(await this.suites.create(input, userId));
  }

  async updateSuite(id: string, input: UpdateSuiteRequest): Promise<Suite> {
    const { expectedUpdatedAt, ...patch } = input;
    const stored = await this.require(this.suites, 'suite', id);
    const expected = this.expected(stored, expectedUpdatedAt);
    if (patch.members) await this.checkMembers(patch.members, stored.members);
    return toSuite(await this.changed(await this.suites.change(id, patch, expected)));
  }

  // ---- any kind

  // Who still refers to it is reported; their steps and members fail when they run.
  async delete(kind: TestKind, id: string): Promise<DeletedTest> {
    const usedBy = await this.usedBy(kind, id);
    if (!(await this.repoFor(kind).delete(id))) throw notFound(NOT_FOUND[kind]);
    return { ok: true, usedBy };
  }

  async bulkDelete(ids: string[], dryRun = false): Promise<BulkDeletedTests> {
    const unique = [...new Set(ids)];
    const gone = new Set(unique);
    let deleted = 0;
    const usedBy = new Map<string, UsedBy[number]>();
    for (const id of unique) {
      const found = await this.find(id);
      if (!found) continue;
      for (const u of await this.usedBy(found.kind, id)) if (!gone.has(u.id)) usedBy.set(u.id, u);
      if (!dryRun && (await this.repoFor(found.kind).delete(id))) deleted++;
    }
    return { deleted, usedBy: [...usedBy.values()] };
  }

  async duplicate(id: string, userId: string | null): Promise<TestSummary> {
    const found = await this.find(id);
    if (!found) throw notFound('Test not found');
    if (found.kind === 'test-case') {
      const r = found.row as TestCaseRow;
      const copy = await this.cases.create(
        {
          name: copyName(r.name),
          description: r.description,
          tags: r.tags,
          apiId: r.apiId,
          environmentId: r.environmentId,
          request: r.request,
          assertions: r.assertions,
        },
        userId,
      );
      return summaryOf(summaryRow('test-case', copy));
    }
    if (found.kind === 'workflow') {
      const r = found.row as WorkflowRow;
      const copy = await this.workflows.create(
        {
          name: copyName(r.name),
          description: r.description,
          tags: r.tags,
          environmentId: r.environmentId,
          variables: r.variables,
          steps: r.steps,
        },
        userId,
      );
      return summaryOf(summaryRow('workflow', copy));
    }
    const r = found.row as SuiteRow;
    const copy = await this.suites.create(
      { name: copyName(r.name), description: r.description, members: r.members },
      userId,
    );
    return summaryOf(summaryRow('suite', copy));
  }

  // One test case per endpoint. Endpoints that no longer exist are skipped; repeats are named
  // "name (2)", "name (3)" after the tests already made from that endpoint.
  async fromApis(apiIds: string[], userId: string | null): Promise<CreatedTests> {
    const tests: TestSummary[] = [];
    for (const apiId of apiIds) {
      const def = await this.definitions.findById(apiId);
      if (!def) continue;
      const existing = (await this.library.usage([apiId])).get(apiId) ?? [];
      const already = existing.filter((u) => u.kind === 'test-case').length;
      const base = (def.operationId?.trim() || `${def.method} ${def.path}`).slice(0, MAX_NAME - 6);
      const row = await this.cases.create(
        {
          name: already > 0 ? `${base} (${already + 1})` : base,
          description: '',
          tags: [],
          apiId,
          environmentId: null,
          request: requestFromEndpoint(def),
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        },
        userId,
      );
      tests.push(summaryOf(summaryRow('test-case', row)));
    }
    if (tests.length === 0) throw notFound('None of these endpoints exist in this workspace.');
    return { tests };
  }

  // ---- helpers

  private repoFor(kind: TestKind) {
    return kind === 'test-case' ? this.cases : kind === 'workflow' ? this.workflows : this.suites;
  }

  private async find(
    id: string,
  ): Promise<{ kind: TestKind; row: TestCaseRow | WorkflowRow | SuiteRow } | undefined> {
    const tc = await this.cases.get(id);
    if (tc) return { kind: 'test-case', row: tc };
    const wf = await this.workflows.get(id);
    if (wf) return { kind: 'workflow', row: wf };
    const s = await this.suites.get(id);
    return s ? { kind: 'suite', row: s } : undefined;
  }

  private async require<R>(
    repo: { get(id: string): Promise<R | undefined> },
    kind: TestKind,
    id: string,
  ) {
    const row = await repo.get(id);
    if (!row) throw notFound(NOT_FOUND[kind]);
    return row;
  }

  // The stored row must still be the copy the caller edited.
  private expected(stored: Stamped, expectedUpdatedAt: string | undefined): Date | undefined {
    if (!expectedUpdatedAt) return undefined;
    const expected = new Date(expectedUpdatedAt);
    if (expected.getTime() !== stored.updatedAt.getTime()) throw preconditionFailed(STALE);
    return expected;
  }

  // Undefined from a conditional change: someone saved in between.
  private async changed<R>(row: R | undefined): Promise<R> {
    if (!row) throw preconditionFailed(STALE);
    return row;
  }

  private async usedBy(kind: TestKind, id: string): Promise<UsedBy> {
    if (kind === 'suite') return [];
    const workflows =
      kind === 'workflow'
        ? (await this.workflows.usingWorkflow(id)).map((w) => ({ ...w, kind: 'workflow' as const }))
        : [];
    const suites = (await this.suites.including(kind, id)).map((s) => ({
      ...s,
      kind: 'suite' as const,
    }));
    return [...workflows, ...suites];
  }

  private async checkEnvironment(id: string | null | undefined) {
    if (id && !(await this.environments.findById(id))) throw badRequest(UNKNOWN_ENVIRONMENT);
  }

  private async checkEndpoint(id: string | null | undefined) {
    if (id && !(await this.definitions.findById(id))) {
      throw badRequest('Choose an endpoint from this workspace.');
    }
  }

  // New references must exist here. Ones already stored may point at a test deleted since: they
  // are kept (the run reports it), so they never block a save such as a rename.
  private async checkSteps(steps: WorkflowStep[], selfId?: string, stored: WorkflowStep[] = []) {
    const nested = [
      ...new Set(steps.flatMap((s) => (s.type === 'workflow' ? [s.workflowId] : []))),
    ];
    if (selfId && nested.includes(selfId)) throw badRequest("A workflow can't run itself.");
    const kept = new Set(stored.flatMap((s) => (s.type === 'workflow' ? [s.workflowId] : [])));
    const found = new Set((await this.workflows.findByIds(nested)).map((w) => w.id));
    const missing = steps.find(
      (s) => s.type === 'workflow' && !found.has(s.workflowId) && !kept.has(s.workflowId),
    );
    if (missing)
      throw badRequest(`Step "${missing.name}" runs a workflow that isn't in this workspace.`);
  }

  private async checkMembers(members: SuiteMember[], stored: SuiteMember[] = []) {
    const kept = new Set(stored.map((m) => `${m.kind}:${m.id}`));
    const caseIds = members.filter((m) => m.kind === 'test-case').map((m) => m.id);
    const flowIds = members.filter((m) => m.kind === 'workflow').map((m) => m.id);
    const cases = new Set((await this.cases.findByIds(caseIds)).map((r) => r.id));
    const flows = new Set((await this.workflows.findByIds(flowIds)).map((r) => r.id));
    const missing = members.find(
      (m) => !(m.kind === 'test-case' ? cases : flows).has(m.id) && !kept.has(`${m.kind}:${m.id}`),
    );
    if (missing) throw badRequest("A test you added to this suite isn't in this workspace.");
  }
}
