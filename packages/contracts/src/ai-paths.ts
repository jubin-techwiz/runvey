import { z } from 'zod';
import {
  AiActionName,
  AiActionRequest,
  AiActionResponse,
  AiConversationDetail,
  AiConversationList,
  AiModelList,
  AiProbeMessageRequest,
  AiProbeRequest,
  AiProvider,
  AiProviderList,
  AiProviderTestRequest,
  AiProviderTestResult,
  AiStatus,
  AiUsageSummary,
  ChatRequest,
  CreateAiProviderRequest,
  UpdateAiProviderRequest,
  UpdateWorkspaceAiCapRequest,
  UpdateWorkspaceAiSettingsRequest,
  WorkspaceAiSettings,
} from './ai.ts';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['AI'];
const id = z.object({ id: z.string() });
const workspaceId = z.object({ workspaceId: z.string() });
const ok = { '200': json(OkResponse, 'Done'), default: errorResponse };

// One path per action: their permission levels differ (explain and review read; the rest write).
const actionPaths: Paths = Object.fromEntries(
  AiActionName.options.map((name) => [
    `/api/ai/actions/${name}`,
    {
      post: {
        tags,
        summary: `Run ${name} and return its proposal`,
        description:
          'The result is cached by the redacted context; send fresh: true to ask again. Nothing is applied.',
        requestBody: jsonBody(AiActionRequest),
        responses: { '200': json(AiActionResponse, 'The proposal'), default: errorResponse },
      },
    },
  ]),
);

export const aiPaths: Paths = {
  ...actionPaths,
  '/api/instance/ai/providers': {
    get: {
      tags,
      summary: 'The AI providers on this instance',
      description: 'Keys are never returned; hasKey says whether one is stored.',
      responses: { '200': json(AiProviderList, 'Providers'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Add an AI provider',
      requestBody: jsonBody(CreateAiProviderRequest),
      responses: { '201': json(AiProvider, 'Created'), default: errorResponse },
    },
  },
  '/api/instance/ai/providers/{id}': {
    patch: {
      tags,
      summary: 'Change an AI provider',
      description: 'Leave apiKey out to keep the stored key; send null to remove it.',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateAiProviderRequest),
      responses: { '200': json(AiProvider, 'Updated'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Remove an AI provider',
      requestParams: { path: id },
      responses: ok,
    },
  },
  '/api/instance/ai/providers/{id}/test': {
    post: {
      tags,
      summary: 'Send one small request to the provider',
      requestParams: { path: id },
      requestBody: jsonBody(AiProviderTestRequest),
      responses: { '200': json(AiProviderTestResult, 'The result'), default: errorResponse },
    },
  },
  '/api/instance/ai/probe/models': {
    post: {
      tags,
      summary: 'List the models of a provider, saved or not',
      description:
        "Free for every preset. Leave apiKey out with providerId to use that provider's saved key.",
      requestBody: jsonBody(AiProbeRequest),
      responses: {
        '200': json(AiModelList, 'Models, with what the provider reports'),
        default: errorResponse,
      },
    },
  },
  '/api/instance/ai/probe/message': {
    post: {
      tags,
      summary: 'Send one short test message to a provider, saved or not',
      description: 'A paid provider bills the few tokens it uses.',
      requestBody: jsonBody(AiProbeMessageRequest),
      responses: { '200': json(AiProviderTestResult, 'The result'), default: errorResponse },
    },
  },
  '/api/instance/ai/workspaces/{workspaceId}': {
    get: {
      tags,
      summary: "A workspace's AI settings",
      requestParams: { path: workspaceId },
      responses: { '200': json(WorkspaceAiSettings, 'Settings'), default: errorResponse },
    },
    patch: {
      tags,
      summary: "Set a workspace's monthly token cap",
      requestParams: { path: workspaceId },
      requestBody: jsonBody(UpdateWorkspaceAiCapRequest),
      responses: { '200': json(WorkspaceAiSettings, 'Updated'), default: errorResponse },
    },
  },
  '/api/ai/status': {
    get: {
      tags,
      summary: 'Whether AI is available in this workspace, and why not',
      responses: { '200': json(AiStatus, 'Status'), default: errorResponse },
    },
  },
  '/api/ai/settings': {
    get: {
      tags,
      summary: "This workspace's AI settings",
      responses: { '200': json(WorkspaceAiSettings, 'Settings'), default: errorResponse },
    },
    patch: {
      tags,
      summary: 'Turn AI on or off for this workspace',
      requestBody: jsonBody(UpdateWorkspaceAiSettingsRequest),
      responses: { '200': json(WorkspaceAiSettings, 'Updated'), default: errorResponse },
    },
  },
  '/api/ai/usage': {
    get: {
      tags,
      summary: "This month's AI usage in this workspace",
      responses: { '200': json(AiUsageSummary, 'Usage'), default: errorResponse },
    },
  },
  '/api/ai/chat': {
    post: {
      tags,
      summary: 'Ask the assistant; the answer streams as server-sent events',
      description: 'Events: delta (text), done (message and conversation ids), error (code).',
      requestBody: jsonBody(ChatRequest),
      responses: {
        '200': {
          description: 'An event stream',
          content: { 'text/event-stream': { schema: z.string() } },
        },
        default: errorResponse,
      },
    },
  },
  '/api/ai/conversations': {
    get: {
      tags,
      summary: 'Your conversations in this workspace',
      responses: { '200': json(AiConversationList, 'Conversations'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete all your conversations in this workspace',
      responses: ok,
    },
  },
  '/api/ai/conversations/{id}': {
    get: {
      tags,
      summary: 'One conversation with its messages',
      requestParams: { path: id },
      responses: { '200': json(AiConversationDetail, 'The conversation'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete a conversation',
      requestParams: { path: id },
      responses: ok,
    },
  },
};
