import { z } from 'zod';
import {
  ApiDefinition,
  ApiList,
  ApiQuery,
  DiscoverRequest,
  DiscoverResponse,
  ImportRequest,
  ImportResult,
  ReimportApplyRequest,
  ReimportPreview,
  ReimportPreviewRequest,
  SourceList,
  TagList,
  TryRequest,
  TryResponse,
  UpdateApiRequest,
} from './apis.ts';
import { OkResponse } from './auth.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Imports'];
const catalogTags = ['Catalog'];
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
  '/api/sources/{id}/reimport/preview': {
    post: {
      tags,
      summary: 'Compare a new version of a source with what is stored',
      description:
        'Saves nothing. The answer lists added, removed, changed and edited endpoints, graded breaking, non-breaking or info, and a previewId to apply within 15 minutes.',
      requestParams: { path: id },
      requestBody: jsonBody(ReimportPreviewRequest),
      responses: { '200': json(ReimportPreview, 'The comparison'), default: errorResponse },
    },
  },
  '/api/sources/{id}/reimport/apply': {
    post: {
      tags,
      summary: 'Apply a comparison',
      description: 'Each preview applies once. Endpoints keep their ids.',
      requestParams: { path: id },
      requestBody: jsonBody(ReimportApplyRequest),
      responses: { '200': json(ImportResult, 'Re-imported'), default: errorResponse },
    },
  },
  '/api/apis': {
    get: {
      tags: catalogTags,
      summary: "Search the workspace's endpoints",
      description: 'q matches path, summary and operationId, ignoring case.',
      requestParams: { query: ApiQuery },
      responses: { '200': json(ApiList, 'A page of endpoints'), default: errorResponse },
    },
  },
  '/api/apis/tags': {
    get: {
      tags: catalogTags,
      summary: 'Tags, with how many endpoints carry each',
      requestParams: { query: z.object({ sourceId: z.string().optional() }) },
      responses: { '200': json(TagList, 'Tags'), default: errorResponse },
    },
  },
  '/api/apis/{id}': {
    get: {
      tags: catalogTags,
      summary: 'One endpoint',
      requestParams: { path: id },
      responses: { '200': json(ApiDefinition, 'The endpoint'), default: errorResponse },
    },
    patch: {
      tags: catalogTags,
      summary: 'Change an endpoint',
      description: 'A change marks the endpoint edited, so a re-import asks before replacing it.',
      requestParams: { path: id },
      requestBody: jsonBody(UpdateApiRequest),
      responses: { '200': json(ApiDefinition, 'Updated'), default: errorResponse },
    },
  },
  '/api/try': {
    post: {
      tags: catalogTags,
      summary: 'Send one request',
      description:
        "Fills in the environment's variables and default headers. Credentials go only to the environment's hosts; secret values are masked in the answer. A protected environment needs confirmProduction. Network failures are 400 FETCH_FAILED.",
      requestBody: jsonBody(TryRequest),
      responses: { '200': json(TryResponse, 'What the endpoint answered'), default: errorResponse },
    },
  },
};
