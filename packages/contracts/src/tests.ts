import { z } from 'zod';
import { HttpMethod } from './apis.ts';
import { BrowserOperation } from './browser.ts';
import { HeaderName, HeaderValue, VariableName } from './environments.ts';
import { RunStatus, TestKind } from './kinds.ts';
import { RequestForm } from './request-files.ts';

const MiB = 1024 * 1024;
const Name = z.string().trim().min(1, 'Give it a name.').max(200);
const Description = z.string().max(2000);
const Tags = z.array(z.string().trim().min(1).max(50)).max(20);
const Id = z.string().min(1).max(64);
const capped = (max: number, what: string) => (m: Record<string, string>) =>
  Object.keys(m).length <= max || `Use at most ${max} ${what}`;

// One HTTP request, as a test case or an API step stores it. The URL is a full URL or a path
// joined to the environment's base URL; {{variables}} are filled in, then {name} path parameters.
export const RequestSpec = z
  .object({
    method: HttpMethod,
    url: z.string().trim().min(1, 'Enter a URL or a path.').max(8192),
    pathParams: z
      .record(z.string().min(1).max(128), z.string().max(8192))
      .refine(capped(50, 'path parameters'))
      .default({}),
    query: z
      .record(z.string().min(1).max(512), z.string().max(8192))
      .refine(capped(100, 'query parameters'))
      .default({}),
    headers: z.record(HeaderName, HeaderValue).refine(capped(100, 'headers')).default({}),
    body: z
      .string()
      .max(10 * MiB)
      .optional(),
    // Form fields and files, sent as multipart/form-data instead of a body.
    form: RequestForm.optional(),
  })
  .refine((r) => r.body === undefined || r.form === undefined, {
    message: 'Use either a body or form fields, not both.',
    path: ['form'],
  })
  .meta({ id: 'RequestSpec' });
export type RequestSpec = z.infer<typeof RequestSpec>;

const AssertionName = z.string().max(200).optional();

// Compared as text: String(actual) === String(expected). expected is literal ({{x}} is not filled).
export const Assertion = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('status'),
      op: z.enum(['equals', 'notEquals']).default('equals'),
      expected: z.number().int().min(100).max(599),
      name: AssertionName,
    }),
    z.object({
      type: z.literal('contains'),
      expected: z.string().min(1).max(10_000),
      name: AssertionName,
    }),
    z
      .object({
        type: z.literal('jsonpath'),
        jsonPath: z.string().trim().min(1).max(500),
        op: z.enum(['exists', 'equals', 'notEquals', 'matches']).default('exists'),
        expected: z.string().max(10_000).optional(),
        name: AssertionName,
      })
      .refine((a) => a.op === 'exists' || a.expected !== undefined, {
        message: 'Enter the expected value.',
        path: ['expected'],
      }),
  ])
  .meta({ id: 'Assertion' });
export type Assertion = z.infer<typeof Assertion>;
const Assertions = z.array(Assertion).max(50);

export const AssertionResult = z
  .object({
    name: z.string(),
    passed: z.boolean(),
    expected: z.string().optional(),
    actual: z.string().optional(),
    detail: z.string().optional(),
  })
  .meta({ id: 'AssertionResult' });
export type AssertionResult = z.infer<typeof AssertionResult>;

export const Extract = z
  .object({ variable: VariableName, jsonPath: z.string().trim().min(1).max(500) })
  .meta({ id: 'Extract' });
export type Extract = z.infer<typeof Extract>;
const Extracts = z.array(Extract).max(50);

export const PollOptions = z
  .object({
    until: z.array(Assertion).min(1).max(10),
    failWhen: z.array(Assertion).max(10).default([]),
    intervalMs: z.number().int().min(500).max(60_000).default(5000),
    timeoutMs: z.number().int().min(1000).max(1_800_000).default(300_000),
    backoff: z.enum(['none', 'linear', 'exponential']).default('none'),
    honourRetryAfter: z.boolean().default(true),
    retryAfterJsonPath: z.string().trim().max(500).optional(),
  })
  .meta({ id: 'PollOptions' });
export type PollOptions = z.infer<typeof PollOptions>;

export const TransformOperation = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('jwt-decode'), input: z.string().min(1).max(10_000) }),
    z.object({
      op: z.literal('json-parse'),
      input: z
        .string()
        .min(1)
        .max(10 * MiB),
    }),
    z.object({
      op: z.literal('set-variable'),
      variables: z
        .array(z.object({ name: VariableName, value: z.string().max(10_000) }))
        .min(1)
        .max(50),
    }),
    z.object({ op: z.literal('js-expr'), expression: z.string().min(1).max(20_000) }),
  ])
  .meta({ id: 'TransformOperation' });
export type TransformOperation = z.infer<typeof TransformOperation>;

const StepBase = {
  id: z.string().min(1).max(64),
  name: Name,
  enabled: z.boolean().default(true),
  continueOnFailure: z.boolean().default(false),
};

export const WorkflowStep = z
  .discriminatedUnion('type', [
    z.object({
      ...StepBase,
      type: z.literal('api'),
      apiId: Id.nullable().default(null),
      request: RequestSpec,
      assertions: Assertions.default([]),
      extracts: Extracts.default([]),
      poll: PollOptions.nullable().default(null),
    }),
    z.object({
      ...StepBase,
      type: z.literal('transform'),
      transform: TransformOperation,
      extracts: Extracts.default([]),
    }),
    z.object({ ...StepBase, type: z.literal('workflow'), workflowId: Id }),
    z.object({ ...StepBase, type: z.literal('browser'), browser: BrowserOperation }),
  ])
  .meta({ id: 'WorkflowStep' });
export type WorkflowStep = z.infer<typeof WorkflowStep>;

const Steps = z
  .array(WorkflowStep)
  .max(200)
  .superRefine((steps, ctx) => {
    const seen = new Set<string>();
    for (const s of steps) {
      if (seen.has(s.id)) {
        ctx.addIssue({ code: 'custom', message: `Each step needs a different id: "${s.id}".` });
        return;
      }
      seen.add(s.id);
    }
  });

const WorkflowVariables = z
  .array(z.object({ name: VariableName, value: z.string().max(10_000) }))
  .max(100);

export const SuiteMember = z
  .object({ kind: z.enum(['test-case', 'workflow']), id: Id })
  .meta({ id: 'SuiteMember' });
export type SuiteMember = z.infer<typeof SuiteMember>;
const Members = z.array(SuiteMember).max(200);

const stamps = { createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() };

export const TestCase = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    tags: z.array(z.string()),
    apiId: z.string().nullable(),
    environmentId: z.string().nullable(),
    request: RequestSpec,
    assertions: z.array(Assertion),
    ...stamps,
  })
  .meta({ id: 'TestCase' });
export type TestCase = z.infer<typeof TestCase>;

// What a workflow version keeps: everything a save can change.
export const WorkflowContent = z
  .object({
    name: z.string(),
    description: z.string(),
    tags: z.array(z.string()),
    environmentId: z.string().nullable(),
    variables: z.array(z.object({ name: z.string(), value: z.string() })),
    steps: z.array(WorkflowStep),
  })
  .meta({ id: 'WorkflowContent' });
export type WorkflowContent = z.infer<typeof WorkflowContent>;

// How a version came to be. `by` is the person's display name when it was saved; null for a
// workflow that existed before history was kept.
export const WorkflowChange = z
  .object({
    at: z.iso.datetime(),
    by: z.string().nullable(),
    via: z.enum(['created', 'edited', 'restored']),
    summary: z.string(),
  })
  .meta({ id: 'WorkflowChange' });
export type WorkflowChange = z.infer<typeof WorkflowChange>;

export const Workflow = z
  .object({
    id: z.string(),
    ...WorkflowContent.shape,
    // The current version's number, and how it came to be (null: before history was kept).
    version: z.number().int().min(1),
    lastChange: WorkflowChange.nullable(),
    ...stamps,
  })
  .meta({ id: 'Workflow' });
export type Workflow = z.infer<typeof Workflow>;

export const WorkflowVersionSummary = z
  .object({
    version: z.number().int().min(1),
    current: z.boolean(),
    change: WorkflowChange.nullable(),
  })
  .meta({ id: 'WorkflowVersionSummary' });
export type WorkflowVersionSummary = z.infer<typeof WorkflowVersionSummary>;

// Newest first. Only the newest RUNVEY_WORKFLOW_VERSIONS are kept.
export const WorkflowVersions = z
  .object({ versions: z.array(WorkflowVersionSummary) })
  .meta({ id: 'WorkflowVersions' });
export type WorkflowVersions = z.infer<typeof WorkflowVersions>;

export const WorkflowVersion = WorkflowVersionSummary.extend({ content: WorkflowContent }).meta({
  id: 'WorkflowVersion',
});
export type WorkflowVersion = z.infer<typeof WorkflowVersion>;

export const Suite = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    members: z.array(SuiteMember),
    ...stamps,
  })
  .meta({ id: 'Suite' });
export type Suite = z.infer<typeof Suite>;

// The updatedAt of the copy being edited. When it is no longer current, the save is refused
// (412) instead of overwriting someone else's changes.
const expectedUpdatedAt = z.iso.datetime().optional();

export const CreateTestCaseRequest = z
  .object({
    name: Name,
    description: Description.default(''),
    tags: Tags.default([]),
    apiId: Id.nullable().default(null),
    environmentId: Id.nullable().default(null),
    request: RequestSpec,
    assertions: Assertions.default([{ type: 'status', op: 'equals', expected: 200 }]),
  })
  .meta({ id: 'CreateTestCaseRequest' });
export type CreateTestCaseRequest = z.infer<typeof CreateTestCaseRequest>;

export const UpdateTestCaseRequest = z
  .object({
    name: Name.optional(),
    description: Description.optional(),
    tags: Tags.optional(),
    apiId: Id.nullable().optional(),
    environmentId: Id.nullable().optional(),
    request: RequestSpec.optional(),
    assertions: Assertions.optional(),
    expectedUpdatedAt,
  })
  .meta({ id: 'UpdateTestCaseRequest' });
export type UpdateTestCaseRequest = z.infer<typeof UpdateTestCaseRequest>;

export const CreateWorkflowRequest = z
  .object({
    name: Name,
    description: Description.default(''),
    tags: Tags.default([]),
    environmentId: Id.nullable().default(null),
    variables: WorkflowVariables.default([]),
    steps: Steps.default([]),
  })
  .meta({ id: 'CreateWorkflowRequest' });
export type CreateWorkflowRequest = z.infer<typeof CreateWorkflowRequest>;

export const UpdateWorkflowRequest = z
  .object({
    name: Name.optional(),
    description: Description.optional(),
    tags: Tags.optional(),
    environmentId: Id.nullable().optional(),
    variables: WorkflowVariables.optional(),
    steps: Steps.optional(),
    expectedUpdatedAt,
  })
  .meta({ id: 'UpdateWorkflowRequest' });
export type UpdateWorkflowRequest = z.infer<typeof UpdateWorkflowRequest>;

export const RestoreWorkflowVersionRequest = z
  .object({ expectedUpdatedAt })
  .meta({ id: 'RestoreWorkflowVersionRequest' });
export type RestoreWorkflowVersionRequest = z.infer<typeof RestoreWorkflowVersionRequest>;

// The workflow as restored, and what changed on the way (a deleted environment is cleared).
export const RestoredWorkflow = z
  .object({ workflow: Workflow, notice: z.string().nullable() })
  .meta({ id: 'RestoredWorkflow' });
export type RestoredWorkflow = z.infer<typeof RestoredWorkflow>;

export const CreateSuiteRequest = z
  .object({ name: Name, description: Description.default(''), members: Members.default([]) })
  .meta({ id: 'CreateSuiteRequest' });
export type CreateSuiteRequest = z.infer<typeof CreateSuiteRequest>;

export const UpdateSuiteRequest = z
  .object({
    name: Name.optional(),
    description: Description.optional(),
    members: Members.optional(),
    expectedUpdatedAt,
  })
  .meta({ id: 'UpdateSuiteRequest' });
export type UpdateSuiteRequest = z.infer<typeof UpdateSuiteRequest>;

export const TestSummary = z
  .object({
    id: z.string(),
    kind: TestKind,
    name: z.string(),
    tags: z.array(z.string()),
    // "GET /pets", "4 steps" or "3 tests".
    detail: z.string(),
    apiId: z.string().nullable(),
    lastRun: z
      .object({ id: z.string(), status: RunStatus, finishedAt: z.iso.datetime().nullable() })
      .nullable(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'TestSummary' });
export type TestSummary = z.infer<typeof TestSummary>;

export const TestListQuery = z
  .object({
    kind: TestKind.optional(),
    q: z.string().trim().max(200).optional(),
    apiId: Id.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .meta({ id: 'TestListQuery' });
export type TestListQuery = z.infer<typeof TestListQuery>;

export const TestList = z
  .object({ tests: z.array(TestSummary), total: z.number().int().nonnegative() })
  .meta({ id: 'TestList' });
export type TestList = z.infer<typeof TestList>;

export const CreateTestsFromApisRequest = z
  .object({ apiIds: z.array(Id).min(1, 'Pick at least one endpoint.').max(100) })
  .meta({ id: 'CreateTestsFromApisRequest' });
export type CreateTestsFromApisRequest = z.infer<typeof CreateTestsFromApisRequest>;

export const CreatedTests = z.object({ tests: z.array(TestSummary) }).meta({ id: 'CreatedTests' });
export type CreatedTests = z.infer<typeof CreatedTests>;

// Who still refers to a deleted test or workflow; their steps fail at run time.
export const UsedBy = z.array(z.object({ id: z.string(), name: z.string(), kind: TestKind }));
export type UsedBy = z.infer<typeof UsedBy>;

export const DeletedTest = z
  .object({ ok: z.literal(true), usedBy: UsedBy })
  .meta({ id: 'DeletedTest' });
export type DeletedTest = z.infer<typeof DeletedTest>;

export const BulkDeleteTestsRequest = z
  .object({
    ids: z.array(Id).min(1).max(500),
    // Reports who uses the selection without deleting it, so the UI can warn first.
    dryRun: z.boolean().default(false),
  })
  .meta({ id: 'BulkDeleteTestsRequest' });
export type BulkDeleteTestsRequest = z.infer<typeof BulkDeleteTestsRequest>;

export const BulkDeletedTests = z
  .object({ deleted: z.number().int().nonnegative(), usedBy: UsedBy })
  .meta({ id: 'BulkDeletedTests' });
export type BulkDeletedTests = z.infer<typeof BulkDeletedTests>;
