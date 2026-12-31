import { z } from 'zod';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import { StartedRun } from './runs.ts';
import {
  CreateScheduleRequest,
  Schedule,
  ScheduleEventList,
  ScheduleList,
  SchedulePreview,
  SchedulePreviewQuery,
  UpdateScheduleRequest,
} from './schedules.ts';

const tags = ['Schedules'];
const id = z.object({ id: z.string() });

export const schedulesPaths: Paths = {
  '/api/schedules': {
    get: {
      tags,
      summary: "The workspace's schedules",
      responses: { '200': json(ScheduleList, 'Schedules'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Create a schedule',
      description: 'A protected environment needs confirmProduction.',
      requestBody: jsonBody(CreateScheduleRequest),
      responses: { '201': json(Schedule, 'Created'), default: errorResponse },
    },
  },
  '/api/schedules/preview': {
    get: {
      tags,
      summary: 'The next 5 runs of a cron expression in a time zone',
      description:
        'An expression that never runs is a 200 answer with valid: false and the reason.',
      requestParams: { query: SchedulePreviewQuery },
      responses: { '200': json(SchedulePreview, 'The preview'), default: errorResponse },
    },
  },
  '/api/schedules/{id}': {
    get: {
      tags,
      summary: 'One schedule',
      requestParams: { path: id },
      responses: { '200': json(Schedule, 'The schedule'), default: errorResponse },
    },
    patch: {
      tags,
      summary: 'Change a schedule',
      description: 'Only the fields sent change, nested ones too.',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateScheduleRequest),
      responses: { '200': json(Schedule, 'Updated'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete a schedule',
      description: 'Its runs stay in Runs.',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Deleted'), default: errorResponse },
    },
  },
  '/api/schedules/{id}/run': {
    post: {
      tags,
      summary: 'Run a schedule now',
      description:
        'A run labelled with the schedule that never sends an alert. Works on a paused schedule; 409 while it is running.',
      requestParams: { path: id },
      responses: { '202': json(StartedRun, 'Queued'), default: errorResponse },
    },
  },
  '/api/schedules/{id}/events': {
    get: {
      tags,
      summary: "A schedule's skipped, missed and interrupted entries, newest first",
      requestParams: { path: id },
      responses: { '200': json(ScheduleEventList, 'Entries'), default: errorResponse },
    },
  },
};
