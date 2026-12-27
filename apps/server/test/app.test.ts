import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HealthResponse } from '@runvey/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadEnv } from '../src/config/env.ts';

const env = loadEnv({ LOG_LEVEL: 'fatal' });

describe('api', () => {
  it('health ok', async () => {
    const res = await request(createApp(env, { version: '9.9.9' })).get('/api/health');
    expect(res.status).toBe(200);
    expect(HealthResponse.parse(res.body).version).toBe('9.9.9');
  });

  it('openapi served', async () => {
    const res = await request(createApp(env)).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
  });

  it('unknown api is json 404', async () => {
    const res = await request(createApp(env)).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'No API route GET /api/nope' },
    });
  });

  it('errors never leak stack', async () => {
    const app = createApp(env, {
      extend: (api) => {
        api.get('/boom', () => {
          throw new Error('/secret/path boom');
        });
      },
    });
    const res = await request(app).get('/api/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
    expect(JSON.stringify(res.body)).not.toContain('/secret/path');
  });

  it('security headers', async () => {
    const res = await request(createApp(env)).get('/api/health');
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
});

describe('csp', () => {
  it('allows exactly the inline theme script in web/index.html', async () => {
    const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
    expect(inline).toHaveLength(1);
    const hash = createHash('sha256')
      .update(inline[0] ?? '')
      .digest('base64');
    const res = await request(createApp(env)).get('/api/health');
    expect(res.headers['content-security-policy']).toContain(`script-src 'self' 'sha256-${hash}'`);
  });
});

describe('web serving', () => {
  it('spa fallback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root></div>');
    const app = createApp(loadEnv({ LOG_LEVEL: 'fatal', SERVE_WEB: 'true', WEB_DIST_DIR: dir }));
    const page = await request(app).get('/tools/diff-studio').set('Accept', 'text/html');
    expect(page.status).toBe(200);
    expect(page.text).toContain('id=root');
    const asset = await request(app).get('/assets/missing.js');
    expect(asset.status).toBe(404);
    expect(asset.text).not.toContain('id=root');
  });

  it('spa fallback serves pages whose path only starts with "api"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root></div>');
    const app = createApp(loadEnv({ LOG_LEVEL: 'fatal', SERVE_WEB: 'true', WEB_DIST_DIR: dir }));
    const page = await request(app).get('/apis').set('Accept', 'text/html');
    expect(page.status).toBe(200);
    expect(page.text).toContain('id=root');
    const api = await request(app).get('/api').set('Accept', 'text/html');
    expect(api.status).toBe(404);
    expect(api.headers['content-type']).toContain('application/json');
  });
});

describe('env', () => {
  it('env rejects bad port', () => {
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/PORT/);
  });
});
