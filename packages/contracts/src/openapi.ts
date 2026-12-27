import { createDocument } from 'zod-openapi';
import { ErrorEnvelope } from './errors.ts';
import { HealthResponse, ReadyResponse } from './health.ts';

const errorResponse = {
  description: 'Error',
  content: { 'application/json': { schema: ErrorEnvelope } },
};

export type OpenApiDocument = ReturnType<typeof createDocument>;

export function buildOpenApiDocument(opts: { version: string }): OpenApiDocument {
  return createDocument({
    openapi: '3.1.0',
    info: { title: 'Runvey API', version: opts.version },
    paths: {
      '/api/health': {
        get: {
          summary: 'Liveness check',
          responses: {
            '200': {
              description: 'The server is running',
              content: { 'application/json': { schema: HealthResponse } },
            },
            default: errorResponse,
          },
        },
      },
      '/api/ready': {
        get: {
          summary: 'Readiness check: the database answers',
          responses: {
            '200': {
              description: 'Ready to serve requests',
              content: { 'application/json': { schema: ReadyResponse } },
            },
            '503': {
              description: 'A dependency is down',
              content: { 'application/json': { schema: ReadyResponse } },
            },
          },
        },
      },
    },
  });
}
