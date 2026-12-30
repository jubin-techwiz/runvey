import { z } from 'zod';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import { Recording, RecordingEvent, StartRecordingRequest } from './recordings.ts';

const tags = ['Recordings'];
const id = z.object({ id: z.string() });
const idSeq = z.object({ id: z.string(), seq: z.coerce.number().int().min(0) });
const typed =
  'A value typed into a password field always reads ••••••; the real one stays on the server.';

export const recordingsPaths: Paths = {
  '/api/recordings': {
    post: {
      tags,
      summary: 'Start recording a browser flow',
      description:
        'Opens the start URL in its own browser; drive it through the live view (WebSocket /api/live/recordings/{id}). At most five recordings are open at once (409), and each closes after three hours. A start URL the network policy forbids is refused (400).',
      requestBody: jsonBody(StartRecordingRequest),
      responses: { '201': json(Recording, 'Recording'), default: errorResponse },
    },
  },
  '/api/recordings/{id}': {
    get: {
      tags,
      summary: 'A recording and what it captured',
      description: typed,
      requestParams: { path: id },
      responses: { '200': json(Recording, 'Recording'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Discard a recording',
      description: 'Closes its browser and forgets what it captured.',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Discarded'), default: errorResponse },
    },
  },
  '/api/recordings/{id}/stop': {
    post: {
      tags,
      summary: 'Stop recording',
      description:
        'Closes the browser and keeps what was captured for the review. Stopping a stopped recording returns it unchanged.',
      requestParams: { path: id },
      responses: { '200': json(Recording, 'Stopped'), default: errorResponse },
    },
  },
  '/api/recordings/{id}/events/{seq}': {
    delete: {
      tags,
      summary: 'Remove a captured action',
      description: 'It stays in the list, marked removed, so later actions keep their numbers.',
      requestParams: { path: idSeq },
      responses: { '200': json(OkResponse, 'Removed'), default: errorResponse },
    },
  },
  '/api/recordings/{id}/screenshots/{seq}': {
    get: {
      tags,
      summary: 'The screenshot taken after a captured action',
      requestParams: { path: idSeq },
      responses: {
        '200': {
          description: 'The screenshot',
          content: { 'image/jpeg': { schema: z.string().meta({ format: 'binary' }) } },
        },
        default: errorResponse,
      },
    },
  },
  '/api/workspaces/{workspaceId}/recordings/{id}/stream': {
    get: {
      tags,
      summary: "A recording's events (server-sent events)",
      description: `What was already captured, then each new action, until it stops or closes. The workspace is in the path because EventSource cannot send headers. ${typed}`,
      requestParams: { path: z.object({ workspaceId: z.string(), id: z.string() }) },
      responses: {
        '200': {
          description: 'A text/event-stream of RecordingEvent',
          content: { 'text/event-stream': { schema: RecordingEvent } },
        },
        default: errorResponse,
      },
    },
  },
};
