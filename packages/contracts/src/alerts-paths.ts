import { z } from 'zod';
import {
  AlertChannel,
  AlertChannelList,
  AlertTestResult,
  CreateAlertChannelRequest,
  UpdateAlertChannelRequest,
} from './alerts.ts';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Alerts'];
const id = z.object({ id: z.string() });

export const alertsPaths: Paths = {
  '/api/alert-channels': {
    get: {
      tags,
      summary: "The workspace's alert channels",
      description: 'A webhook URL is never returned, only its host.',
      responses: { '200': json(AlertChannelList, 'Channels'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Create an alert channel',
      description: 'Email channels need an SMTP server (emailAvailable).',
      requestBody: jsonBody(CreateAlertChannelRequest),
      responses: { '201': json(AlertChannel, 'Created'), default: errorResponse },
    },
  },
  '/api/alert-channels/{id}': {
    patch: {
      tags,
      summary: 'Change an alert channel',
      description:
        'A missing webhook URL, or "***", keeps the stored one; so does a missing format.',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateAlertChannelRequest),
      responses: { '200': json(AlertChannel, 'Updated'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete an alert channel',
      description: 'Schedules that used it stop sending to it.',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Deleted'), default: errorResponse },
    },
  },
  '/api/alert-channels/{id}/test': {
    post: {
      tags,
      summary: 'Send a test message',
      description: 'Always 200: ok false, with the reason, when the channel could not be reached.',
      requestParams: { path: id },
      responses: { '200': json(AlertTestResult, 'The result'), default: errorResponse },
    },
  },
};
