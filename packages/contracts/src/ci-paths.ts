import { z } from 'zod';
import { CiRun, CiRunQuery, CiTargets, StartCiRunRequest } from './ci.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['CI'];
const id = z.object({ id: z.string() });
const security = [{ bearer: [] }];

export const ciPaths: Paths = {
  '/api/ci/targets': {
    get: {
      tags,
      security,
      summary: 'What a pipeline can run, and where',
      responses: { '200': json(CiTargets, 'Targets and environments'), default: errorResponse },
    },
  },
  '/api/ci/runs': {
    post: {
      tags,
      security,
      summary: 'Start a run (a token with the run scope)',
      description:
        'Answers 202 with Location. 409 PRODUCTION_CONFIRM on a protected environment unless the token allows production; 429 QUEUE_FULL with 50 CI runs waiting.',
      requestBody: jsonBody(StartCiRunRequest),
      responses: { '202': json(CiRun, 'Queued'), default: errorResponse },
    },
  },
  '/api/ci/runs/{id}': {
    get: {
      tags,
      security,
      summary: "A CI run's status",
      description:
        'With ?wait=<seconds> (at most 120) the answer waits until the run finishes or the time is up.',
      requestParams: { path: id, query: CiRunQuery },
      responses: { '200': json(CiRun, 'The run'), default: errorResponse },
    },
    delete: {
      tags,
      security,
      summary: 'Cancel a CI run (a token with the run scope)',
      description: '409 once it has finished.',
      requestParams: { path: id },
      responses: { '200': json(CiRun, 'Cancelled'), default: errorResponse },
    },
  },
  '/api/ci/runs/{id}/junit': {
    get: {
      tags,
      security,
      summary: "A finished CI run's results as JUnit XML",
      description: '409 until the run has finished.',
      requestParams: { path: id },
      responses: {
        '200': {
          description: 'JUnit XML',
          content: { 'application/xml': { schema: { type: 'string' } } },
        },
        default: errorResponse,
      },
    },
  },
  '/api/ci/runvey-ci.sh': {
    get: {
      tags,
      summary: 'The pipeline script (bash, curl and jq)',
      responses: {
        '200': {
          description: 'The script',
          content: { 'text/x-shellscript': { schema: { type: 'string' } } },
        },
      },
    },
  },
};
