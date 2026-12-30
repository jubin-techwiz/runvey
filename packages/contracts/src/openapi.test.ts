import { describe, expect, it } from 'vitest';
import { ErrorEnvelope } from './errors.ts';
import { HealthResponse } from './health.ts';
import { buildOpenApiDocument } from './openapi.ts';

describe('openapi document', () => {
  const doc = buildOpenApiDocument({ version: '0.1.0' });

  it('document is openapi 3.1', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Runvey API');
  });

  it('sign-in paths documented', () => {
    expect(doc.paths?.['/api/auth/login']?.post?.requestBody).toBeDefined();
    expect(doc.paths?.['/api/auth/sessions/{id}']?.delete).toBeDefined();
    expect(doc.paths?.['/api/invitations/accept']?.post?.responses?.['201']).toBeDefined();
    expect(doc.components?.schemas?.AuthState).toBeDefined();
  });

  it('every M2 path is in the OpenAPI document', () => {
    const p = doc.paths ?? {};
    const expected: [string, 'get' | 'post' | 'patch' | 'delete'][] = [
      ['/api/tests', 'get'],
      ['/api/tests/from-apis', 'post'],
      ['/api/tests/{id}/duplicate', 'post'],
      ['/api/tests/bulk-delete', 'post'],
      ['/api/test-cases', 'post'],
      ['/api/test-cases/{id}', 'get'],
      ['/api/test-cases/{id}', 'patch'],
      ['/api/test-cases/{id}', 'delete'],
      ['/api/workflows', 'post'],
      ['/api/workflows/{id}', 'get'],
      ['/api/workflows/{id}', 'patch'],
      ['/api/workflows/{id}', 'delete'],
      ['/api/suites', 'post'],
      ['/api/suites/{id}', 'get'],
      ['/api/suites/{id}', 'patch'],
      ['/api/suites/{id}', 'delete'],
      ['/api/runs', 'post'],
      ['/api/runs', 'get'],
      ['/api/runs/{id}', 'get'],
      ['/api/runs/{id}', 'delete'],
      ['/api/runs/{id}/cancel', 'post'],
      ['/api/runs/{id}/screenshots/{n}', 'get'],
      ['/api/workspaces/{workspaceId}/runs/{runId}/events', 'get'],
      ['/api/home', 'get'],
      ['/api/home/seen', 'post'],
      ['/api/recordings', 'post'],
      ['/api/recordings/{id}', 'get'],
      ['/api/recordings/{id}', 'delete'],
      ['/api/recordings/{id}/stop', 'post'],
      ['/api/recordings/{id}/review', 'post'],
      ['/api/recordings/{id}/events/{seq}', 'delete'],
      ['/api/recordings/{id}/screenshots/{seq}', 'get'],
      ['/api/workspaces/{workspaceId}/recordings/{id}/stream', 'get'],
      ['/api/recordings/{id}/api-draft', 'post'],
      ['/api/api-drafts/from-run', 'post'],
      ['/api/api-drafts/capture-run', 'post'],
      ['/api/api-drafts/preview-run', 'post'],
      ['/api/api-drafts/create', 'post'],
    ];
    const missing = expected.filter(([path, method]) => !p[path]?.[method]).map((e) => e.join(' '));
    expect(missing).toEqual([]);
    for (const s of [
      'TestCase',
      'Workflow',
      'Suite',
      'Run',
      'RunSummary',
      'RunEvent',
      'HomeSummary',
      'Recording',
      'RecordingEvent',
      'ApiDraft',
      'PreviewRunResult',
    ]) {
      expect(doc.components?.schemas?.[s], s).toBeDefined();
    }
  });

  it('health path documented', () => {
    expect(doc.paths?.['/api/health']?.get?.responses?.['200']).toBeDefined();
  });
});

describe('schemas', () => {
  it('health schema rejects wrong status', () => {
    expect(
      HealthResponse.safeParse({ status: 'down', version: '1', uptimeSeconds: 0 }).success,
    ).toBe(false);
  });

  it('error envelope shape', () => {
    expect(ErrorEnvelope.safeParse({ error: { code: 'NOT_FOUND', message: 'x' } }).success).toBe(
      true,
    );
  });
});
