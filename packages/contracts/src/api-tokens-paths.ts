import { z } from 'zod';
import { ApiTokenList, CreateApiTokenRequest, CreatedApiToken } from './api-tokens.ts';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['API tokens'];
const id = z.object({ id: z.string() });

export const apiTokensPaths: Paths = {
  '/api/api-tokens': {
    get: {
      tags,
      summary: "The workspace's API tokens",
      description: 'Never the secret: only its first 12 characters.',
      responses: { '200': json(ApiTokenList, 'Tokens'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Create an API token (workspace admins)',
      description: 'The secret is in this answer only.',
      requestBody: jsonBody(CreateApiTokenRequest),
      responses: { '201': json(CreatedApiToken, 'Created'), default: errorResponse },
    },
  },
  '/api/api-tokens/{id}': {
    delete: {
      tags,
      summary: 'Revoke an API token (workspace admins)',
      description: 'It stops working on the next request.',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Revoked'), default: errorResponse },
    },
  },
};
