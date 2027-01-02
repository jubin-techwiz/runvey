import { createDocument } from 'zod-openapi';
import { aiPaths } from './ai-paths.ts';
import { alertsPaths } from './alerts-paths.ts';
import { apiDraftsPaths } from './api-drafts-paths.ts';
import { apiTokensPaths } from './api-tokens-paths.ts';
import { apisPaths } from './apis-paths.ts';
import { authPaths } from './auth-paths.ts';
import { ciPaths } from './ci-paths.ts';
import { environmentsPaths } from './environments-paths.ts';
import { HealthResponse, ReadyResponse } from './health.ts';
import { helpAskPaths, helpPaths, toolsPaths } from './help-paths.ts';
import { errorResponse } from './openapi-helpers.ts';
import { recordingsPaths } from './recordings-paths.ts';
import { requestFilesPaths } from './request-files-paths.ts';
import { runsPaths } from './runs-paths.ts';
import { schedulesPaths } from './schedules-paths.ts';
import { testsPaths } from './tests-paths.ts';
import { workspacesPaths } from './workspaces-paths.ts';

export type OpenApiDocument = ReturnType<typeof createDocument>;

export function buildOpenApiDocument(opts: { version: string }): OpenApiDocument {
  return createDocument({
    openapi: '3.1.0',
    info: { title: 'Runvey API', version: opts.version },
    paths: {
      ...authPaths,
      ...workspacesPaths,
      ...environmentsPaths,
      ...apisPaths,
      ...testsPaths,
      ...requestFilesPaths,
      ...runsPaths,
      ...recordingsPaths,
      ...apiDraftsPaths,
      ...schedulesPaths,
      ...aiPaths,
      ...alertsPaths,
      ...apiTokensPaths,
      ...ciPaths,
      ...helpPaths,
      ...helpAskPaths,
      ...toolsPaths,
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
    components: {
      securitySchemes: {
        // An API token (rv_pat_…), accepted on /api/ci only.
        bearer: { type: 'http', scheme: 'bearer' },
      },
    },
  });
}
