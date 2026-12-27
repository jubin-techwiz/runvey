import { z } from 'zod';
import {
  DiscoverRequest,
  DiscoverResponse,
  ImportRequest,
  ImportResult,
  SourceList,
} from './apis.ts';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Imports'];
const id = z.object({ id: z.string() });

export const apisPaths: Paths = {
  '/api/imports/discover': {
    post: {
      tags,
      summary: 'What a URL holds',
      description:
        "Fetches the URL through Runvey's network policy and saves nothing. A Swagger UI page or swagger-config lists its definitions.",
      requestBody: jsonBody(DiscoverRequest),
      responses: {
        '200': json(DiscoverResponse, 'A definition, or the definitions a page lists'),
        default: errorResponse,
      },
    },
  },
  '/api/imports': {
    post: {
      tags,
      summary: 'Import a definition from a URL or pasted text',
      description:
        'OpenAPI 3.0 and 3.1, Swagger 2.0, and Postman Collection v2.0 and v2.1. Up to 30 MB.',
      requestBody: jsonBody(ImportRequest),
      responses: { '201': json(ImportResult, 'Imported'), default: errorResponse },
    },
  },
  '/api/imports/upload': {
    post: {
      tags,
      summary: 'Import a definition file',
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: z.object({
              file: z.string().meta({ format: 'binary', description: 'JSON or YAML, up to 30 MB' }),
            }),
          },
        },
      },
      responses: { '201': json(ImportResult, 'Imported'), default: errorResponse },
    },
  },
  '/api/sources': {
    get: {
      tags,
      summary: "The workspace's imported sources",
      description: 'Secret values are shown as ***.',
      responses: { '200': json(SourceList, 'Sources'), default: errorResponse },
    },
  },
  '/api/sources/{id}': {
    delete: {
      tags,
      summary: 'Delete a source and its endpoints',
      requestParams: { path: id },
      responses: { '200': json(OkResponse, 'Deleted'), default: errorResponse },
    },
  },
};
