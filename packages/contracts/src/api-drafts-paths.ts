import { z } from 'zod';
import {
  ApiDraft,
  CaptureRunRequest,
  CreateFromDraftRequest,
  DraftFromRecordingRequest,
  DraftFromRunRequest,
  PreviewRunRequest,
  PreviewRunResult,
} from './api-drafts.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';
import { Workflow } from './tests.ts';

const tags = ['API drafts'];
const id = z.object({ id: z.string() });
const draftNote =
  'A draft is not stored: the web app holds it and sends it back. It never holds a secret: credentials, cookies and typed values are empty {{variables}}. These routes share a limit of 30 requests a minute per person (429).';

export const apiDraftsPaths: Paths = {
  '/api/recordings/{id}/api-draft': {
    post: {
      tags,
      summary: 'An API workflow draft from a stopped recording',
      description: `The API calls the recording's browser made, filtered, named, grouped by the action that caused them, with values passed from call to call. ${draftNote} 409 while still recording.`,
      requestParams: { path: id },
      requestBody: jsonBody(DraftFromRecordingRequest),
      responses: { '200': json(ApiDraft, 'Draft'), default: errorResponse },
    },
  },
  '/api/api-drafts/from-run': {
    post: {
      tags,
      summary: 'An API workflow draft from a stored run',
      description: `From one browser step of a run in History. Reduced quality: stored calls are masked and cut, so values are not passed from call to call and only status codes are checked. ${draftNote}`,
      requestBody: jsonBody(DraftFromRunRequest),
      responses: { '200': json(ApiDraft, 'Draft'), default: errorResponse },
    },
  },
  '/api/api-drafts/capture-run': {
    post: {
      tags,
      summary: 'Run a workflow once and draft its API calls',
      description: `Really runs the workflow (it may change data, so confirmedRun is required), as a normal run in History, capturing up to 2000 calls. Answers when the run ends. ${draftNote}`,
      requestBody: jsonBody(CaptureRunRequest),
      responses: { '200': json(ApiDraft, 'Draft'), default: errorResponse },
    },
  },
  '/api/api-drafts/preview-run': {
    post: {
      tags,
      summary: "Try a draft's selected calls",
      description:
        'Sends the selected calls in order, passing extracted values along, and stores nothing. Only GET calls are sent unless confirmedMutating is true. A secret with no value stops it before anything is sent. The result is masked.',
      requestBody: jsonBody(PreviewRunRequest),
      responses: { '200': json(PreviewRunResult, 'Results'), default: errorResponse },
    },
  },
  '/api/api-drafts/create': {
    post: {
      tags,
      summary: 'Save a draft as a workflow',
      description:
        'The selected calls become API steps of a new workflow, with the plain variables. Secrets are not saved: the description names them, to set in an environment.',
      requestBody: jsonBody(CreateFromDraftRequest),
      responses: { '201': json(Workflow, 'Workflow'), default: errorResponse },
    },
  },
};
