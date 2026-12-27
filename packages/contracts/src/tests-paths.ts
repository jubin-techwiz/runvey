import { z } from 'zod';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import {
  BulkDeletedTests,
  BulkDeleteTestsRequest,
  CreatedTests,
  CreateSuiteRequest,
  CreateTestCaseRequest,
  CreateTestsFromApisRequest,
  CreateWorkflowRequest,
  DeletedTest,
  Suite,
  TestCase,
  TestList,
  TestListQuery,
  TestSummary,
  UpdateSuiteRequest,
  UpdateTestCaseRequest,
  UpdateWorkflowRequest,
  Workflow,
} from './tests.ts';

const tags = ['Tests'];
const id = z.object({ id: z.string() });
const stale = 'A stale expectedUpdatedAt is refused with 412 PRECONDITION_FAILED.';
const deleted =
  'Tests and workflows that still refer to it are listed in usedBy; their steps fail when they run.';

function crud(
  label: string,
  schema: z.ZodType,
  create: z.ZodType,
  update: z.ZodType,
): [Paths[string], Paths[string]] {
  return [
    {
      post: {
        tags,
        summary: `Create a ${label}`,
        requestBody: jsonBody(create),
        responses: { '201': json(schema, 'Created'), default: errorResponse },
      },
    },
    {
      get: {
        tags,
        summary: `One ${label}`,
        requestParams: { path: id },
        responses: { '200': json(schema, `The ${label}`), default: errorResponse },
      },
      patch: {
        tags,
        summary: `Change a ${label}`,
        description: stale,
        requestParams: { path: id },
        requestBody: jsonBody(update),
        responses: { '200': json(schema, 'Updated'), default: errorResponse },
      },
      delete: {
        tags,
        summary: `Delete a ${label}`,
        description: deleted,
        requestParams: { path: id },
        responses: { '200': json(DeletedTest, 'Deleted'), default: errorResponse },
      },
    },
  ];
}

const [testCases, testCase] = crud(
  'test case',
  TestCase,
  CreateTestCaseRequest,
  UpdateTestCaseRequest,
);
const [workflows, workflow] = crud(
  'workflow',
  Workflow,
  CreateWorkflowRequest,
  UpdateWorkflowRequest,
);
const [suites, suite] = crud('suite', Suite, CreateSuiteRequest, UpdateSuiteRequest);

export const testsPaths: Paths = {
  '/api/tests': {
    get: {
      tags,
      summary: 'Test cases, workflows and suites in one list',
      requestParams: { query: TestListQuery },
      responses: { '200': json(TestList, 'Tests, newest change first'), default: errorResponse },
    },
  },
  '/api/tests/from-apis': {
    post: {
      tags,
      summary: 'Create one test case per endpoint',
      description: 'Each checks for status 200; example values fill its path and query parameters.',
      requestBody: jsonBody(CreateTestsFromApisRequest),
      responses: { '201': json(CreatedTests, 'Created'), default: errorResponse },
    },
  },
  '/api/tests/{id}/duplicate': {
    post: {
      tags,
      summary: 'Copy a test case, workflow or suite',
      requestParams: { path: id },
      responses: { '201': json(TestSummary, 'The copy'), default: errorResponse },
    },
  },
  '/api/tests/bulk-delete': {
    post: {
      tags,
      summary: 'Delete several tests',
      description: deleted,
      requestBody: jsonBody(BulkDeleteTestsRequest),
      responses: { '200': json(BulkDeletedTests, 'Deleted'), default: errorResponse },
    },
  },
  '/api/test-cases': testCases,
  '/api/test-cases/{id}': testCase,
  '/api/workflows': workflows,
  '/api/workflows/{id}': workflow,
  '/api/suites': suites,
  '/api/suites/{id}': suite,
};
