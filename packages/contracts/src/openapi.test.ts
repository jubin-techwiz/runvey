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
