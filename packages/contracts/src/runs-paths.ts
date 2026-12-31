import { z } from 'zod';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import {
  HomeQuery,
  HomeSummary,
  ResumeRunRequest,
  Run,
  RunEvent,
  RunList,
  RunListQuery,
  StartedRun,
  StartRunRequest,
} from './runs.ts';

const tags = ['Runs'];
const id = z.object({ id: z.string() });
const masked = 'Credential headers read [REDACTED] and secret values ***.';

export const runsPaths: Paths = {
  '/api/runs': {
    post: {
      tags,
      summary: 'Start a run',
      description:
        'Queues the run and answers at once; follow it with the events stream. A protected environment needs confirmProduction (409 without it).',
      requestBody: jsonBody(StartRunRequest),
      responses: { '202': json(StartedRun, 'Queued'), default: errorResponse },
    },
    get: {
      tags,
      summary: 'Runs, newest first',
      description: "A suite's member runs are listed only when refId is set.",
      requestParams: { query: RunListQuery },
      responses: { '200': json(RunList, 'Runs'), default: errorResponse },
    },
  },
  '/api/runs/{id}': {
    get: {
      tags,
      summary: 'One run with its steps',
      description: masked,
      requestParams: { path: id },
      responses: { '200': json(Run, 'The run'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete a run',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Deleted'), default: errorResponse },
    },
  },
  '/api/runs/{id}/resume': {
    post: {
      tags,
      summary: 'Re-run a failed workflow run from its failed step',
      description:
        "A new run of the workflow's current definition, on the failed run's environment, starting at the failed step with the values the earlier steps extracted. Refused with 409 CONFLICT and the reason when that isn't possible (see the run's resume field).",
      requestParams: { path: id },
      requestBody: jsonBody(ResumeRunRequest),
      responses: { '202': json(StartedRun, 'Queued'), default: errorResponse },
    },
  },
  '/api/runs/{id}/cancel': {
    post: {
      tags,
      summary: 'Cancel a queued or running run',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Cancelling'), default: errorResponse },
    },
  },
  '/api/runs/{id}/screenshots/{n}': {
    get: {
      tags,
      summary: "One of a run's browser screenshots",
      description:
        "A JPEG, numbered from 1 in the order the run took them (a step's browser.screenshots lists its own). Pictures can't hide secrets the way text does.",
      requestParams: { path: z.object({ id: z.string(), n: z.coerce.number().int().min(1) }) },
      responses: {
        '200': {
          description: 'The screenshot',
          content: { 'image/jpeg': { schema: z.string().meta({ format: 'binary' }) } },
        },
        default: errorResponse,
      },
    },
  },
  '/api/workspaces/{workspaceId}/runs/{runId}/events': {
    get: {
      tags,
      summary: 'Live progress of a run (server-sent events)',
      description:
        'Each event has an id; reconnect with Last-Event-ID (or ?after=) to resume after it. The workspace is in the path because EventSource cannot send headers. ' +
        masked,
      requestParams: {
        path: z.object({ workspaceId: z.string(), runId: z.string() }),
        query: z.object({ after: z.coerce.number().int().min(0).optional() }),
      },
      responses: {
        '200': {
          description: 'A text/event-stream of RunEvent',
          content: { 'text/event-stream': { schema: RunEvent } },
        },
        default: errorResponse,
      },
    },
  },
  '/api/home': {
    get: {
      tags: ['Home'],
      summary: 'What failed since your last visit, and the last 14 days',
      requestParams: { query: HomeQuery },
      responses: { '200': json(HomeSummary, 'Summary'), default: errorResponse },
    },
  },
  '/api/home/seen': {
    post: {
      tags: ['Home'],
      summary: 'Mark Home as seen now',
      responses: { '200': json(OkResponse, 'Saved'), default: errorResponse },
    },
  },
};
