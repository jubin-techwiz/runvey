import { z } from 'zod';
import { errorResponse, json, type Paths } from './openapi-helpers.ts';
import { RequestFile, UploadRequestFileQuery } from './request-files.ts';

const tags = ['Tests'];

export const requestFilesPaths: Paths = {
  '/api/request-files': {
    post: {
      tags,
      summary: 'Upload a file for a request to send',
      description:
        "The body is the file's bytes and Content-Type its type. At most RUNVEY_MAX_REQUEST_FILE_MB (default 10); larger answers 413. The name is reduced to a safe base name.",
      requestParams: { query: UploadRequestFileQuery },
      requestBody: {
        content: { 'application/octet-stream': { schema: z.string().meta({ format: 'binary' }) } },
      },
      responses: { '201': json(RequestFile, 'Uploaded'), default: errorResponse },
    },
  },
  '/api/request-files/{id}': {
    get: {
      tags,
      summary: "An uploaded file's details",
      requestParams: { path: z.object({ id: z.string() }) },
      responses: { '200': json(RequestFile, 'The file'), default: errorResponse },
    },
  },
};
