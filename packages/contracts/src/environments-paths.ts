import { z } from 'zod';
import { OkResponse } from './auth.ts';
import {
  CreateEnvironmentRequest,
  Environment,
  EnvironmentCheck,
  EnvironmentCheckQuery,
  EnvironmentList,
  SelectedEnvironment,
  UpdateEnvironmentRequest,
} from './environments.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Environments'];
const id = z.object({ id: z.string() });
const masked = 'Secret values are shown as ***.';

export const environmentsPaths: Paths = {
  '/api/environments': {
    get: {
      tags,
      summary: "The workspace's environments",
      description: masked,
      responses: { '200': json(EnvironmentList, 'Environments'), default: errorResponse },
    },
    post: {
      tags,
      summary: 'Create an environment',
      requestBody: jsonBody(CreateEnvironmentRequest),
      responses: { '201': json(Environment, 'Created'), default: errorResponse },
    },
  },
  '/api/environments/{id}': {
    get: {
      tags,
      summary: 'One environment',
      description: masked,
      requestParams: { path: id },
      responses: { '200': json(Environment, 'The environment'), default: errorResponse },
    },
    patch: {
      tags,
      summary: 'Change an environment',
      description: 'Values sent as *** keep their saved value.',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateEnvironmentRequest),
      responses: { '200': json(Environment, 'Updated'), default: errorResponse },
    },
    delete: {
      tags,
      summary: 'Delete an environment',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Deleted'), default: errorResponse },
    },
  },
  '/api/environments/{id}/check': {
    get: {
      tags,
      summary: 'What an environment lacks for a test',
      description:
        'Walks a test case, workflow (nested workflows once each) or suite and lists the gaps: APIs with no URL, APIs sharing the fallback URL, undefined {{names}} in URLs, and names that hide a web app. Use "none" as the id for no environment: then only APIs with no URL apply. A warning; it never blocks a run.',
      requestParams: { path: id, query: EnvironmentCheckQuery },
      responses: { '200': json(EnvironmentCheck, 'The gaps'), default: errorResponse },
    },
  },
  '/api/environments/{id}/duplicate': {
    post: {
      tags,
      summary: 'Duplicate an environment',
      description:
        'A new environment named "<name> copy" with the same URLs, API settings and web apps. Secret values are left empty (needsValue) and production protection is off.',
      requestParams: { path: id },
      responses: { '201': json(Environment, 'The copy'), default: errorResponse },
    },
  },
  '/api/preferences/environment': {
    get: {
      tags,
      summary: 'The environment you work against in this workspace',
      responses: {
        '200': json(SelectedEnvironment, 'Your choice, or null'),
        default: errorResponse,
      },
    },
    put: {
      tags,
      summary: 'Choose the environment you work against in this workspace',
      requestBody: jsonBody(SelectedEnvironment),
      responses: { '200': json(SelectedEnvironment, 'Saved'), default: errorResponse },
    },
  },
};
