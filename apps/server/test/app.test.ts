import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HealthResponse } from '@runvey/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadEnv, webDistDirFrom } from '../src/config/env.ts';
import { notFound } from '../src/errors.ts';
import { testKeyring } from './support/keyring.ts';
import { noDb } from './support/no-db.ts';

const env = loadEnv({ DATABASE_URL: 'pglite:memory', LOG_LEVEL: 'fatal' });

describe('api', () => {
  it('health ok', async () => {
    const res = await request(
      createApp(env, { db: noDb, keyring: testKeyring, version: '9.9.9' }),
    ).get('/api/health');
    expect(res.status).toBe(200);
    expect(HealthResponse.parse(res.body).version).toBe('9.9.9');
  });

  it('openapi served', async () => {
    const res = await request(createApp(env, { db: noDb, keyring: testKeyring })).get(
      '/api/openapi.json',
    );
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
  });

  it('unknown api is json 404', async () => {
    const res = await request(createApp(env, { db: noDb, keyring: testKeyring })).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'No API route GET /api/nope' },
    });
  });

  it('errors never leak stack', async () => {
    const app = createApp(env, {
      db: noDb,
      keyring: testKeyring,
      extraRouteLevels: { 'GET /boom': 'public' },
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
    const res = await request(createApp(env, { db: noDb, keyring: testKeyring })).get(
      '/api/health',
    );
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    // Screenshots are fetched with the workspace header and shown from object URLs.
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
});

describe('csp', () => {
  it('allows exactly the inline theme script in web/index.html', async () => {
    const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1] ?? '');
    expect(inline).toHaveLength(1);
    const hash = createHash('sha256')
      .update(inline[0] ?? '')
      .digest('base64');
    const res = await request(createApp(env, { db: noDb, keyring: testKeyring })).get(
      '/api/health',
    );
    expect(res.headers['content-security-policy']).toContain(`script-src 'self' 'sha256-${hash}'`);
  });
});

describe('web serving', () => {
  it('spa fallback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root></div>');
    const app = createApp(
      loadEnv({
        DATABASE_URL: 'pglite:memory',
        LOG_LEVEL: 'fatal',
        SERVE_WEB: 'true',
        WEB_DIST_DIR: dir,
      }),
      { db: noDb, keyring: testKeyring },
    );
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
    const app = createApp(
      loadEnv({
        DATABASE_URL: 'pglite:memory',
        LOG_LEVEL: 'fatal',
        SERVE_WEB: 'true',
        WEB_DIST_DIR: dir,
      }),
      { db: noDb, keyring: testKeyring },
    );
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
    expect(() => loadEnv({ DATABASE_URL: 'pglite:memory', PORT: 'abc' })).toThrow(/PORT/);
  });
});

describe('web serving edge cases', () => {
  function webDir(parent = tmpdir()) {
    const dir = mkdtempSync(join(parent, 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root></div>');
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'app-1a2b3c.js'), 'console.log(1)');
    return dir;
  }
  const appFor = (dir: string) =>
    createApp(
      loadEnv({
        DATABASE_URL: 'pglite:memory',
        LOG_LEVEL: 'fatal',
        SERVE_WEB: 'true',
        WEB_DIST_DIR: dir,
      }),
      { db: noDb, keyring: testKeyring },
    );

  it('serves the app from a folder inside a dot-directory', async () => {
    const hidden = mkdtempSync(join(tmpdir(), '.hidden-'));
    const res = await request(appFor(webDir(hidden)))
      .get('/runs')
      .set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.text).toContain('id=root');
  });

  it('answers HEAD on a deep link like GET', async () => {
    const res = await request(appFor(webDir())).head('/runs').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });

  it('never caches index.html, and caches hashed assets for good', async () => {
    const app = appFor(webDir());
    for (const path of ['/', '/index.html', '/runs']) {
      const res = await request(app).get(path).set('Accept', 'text/html');
      expect(res.headers['cache-control'], path).toBe('no-cache');
    }
    const asset = await request(app).get('/assets/app-1a2b3c.js');
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });
});

describe('web serving startup', () => {
  it('fails fast when the web build is missing', () => {
    const empty = mkdtempSync(join(tmpdir(), 'web-empty-'));
    expect(() =>
      createApp(
        loadEnv({
          DATABASE_URL: 'pglite:memory',
          LOG_LEVEL: 'fatal',
          SERVE_WEB: 'true',
          WEB_DIST_DIR: empty,
        }),
        { db: noDb, keyring: testKeyring },
      ),
    ).toThrow(/index\.html not found/);
  });

  it('serves the index read at startup', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root>v1</div>');
    const app = createApp(
      loadEnv({
        DATABASE_URL: 'pglite:memory',
        LOG_LEVEL: 'fatal',
        SERVE_WEB: 'true',
        WEB_DIST_DIR: dir,
      }),
      { db: noDb, keyring: testKeyring },
    );
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id=root>v2</div>');
    const res = await request(app).get('/runs').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('v1');
  });
});

describe('logging', () => {
  it('redacts credentials from request logs', async () => {
    const lines: string[] = [];
    const app = createApp(loadEnv({ DATABASE_URL: 'pglite:memory', LOG_LEVEL: 'info' }), {
      db: noDb,
      keyring: testKeyring,
      logDestination: { write: (line: string) => lines.push(line) },
    });
    await request(app)
      .get('/api/health')
      .set('Authorization', 'Basic c2VjcmV0')
      .set('Cookie', 'sid=topsecret');
    const out = lines.join('');
    expect(out).toContain('/api/health');
    expect(out).not.toContain('c2VjcmV0');
    expect(out).not.toContain('topsecret');
  });
});

describe('env paths', () => {
  it('decodes the default web folder path', () => {
    expect(webDistDirFrom('file:///srv/my%20apps/runvey/apps/server/dist/config/env.js')).toBe(
      '/srv/my apps/runvey/apps/web/dist',
    );
  });
});

describe('errors', () => {
  it('HttpError becomes the error envelope', async () => {
    const app = createApp(env, {
      db: noDb,
      keyring: testKeyring,
      extraRouteLevels: { 'GET /missing': 'public' },
      extend: (api) => {
        api.get('/missing', () => {
          throw notFound('No such thing.');
        });
      },
    });
    const res = await request(app).get('/api/missing');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'No such thing.' } });
  });

  it('oversized JSON body is 413', async () => {
    const app = createApp(env, {
      db: noDb,
      keyring: testKeyring,
      extraRouteLevels: { 'POST /echo': 'public' },
      extend: (api) => {
        api.post('/echo', (_req, res) => {
          res.json({});
        });
      },
    });
    const res = await request(app)
      .post('/api/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(1_100_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
