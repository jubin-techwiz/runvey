import fs from 'node:fs';
import { chromium } from 'playwright-core';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeProvider } from '../../src/ai/providers/fake.ts';
import {
  BrowserPool,
  BrowserUnavailable,
  CHROMIUM_MISSING,
} from '../../src/browser/browser-pool.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { type AuthTestApp, makeAuthApp, OWNER } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const hasChromium = fs.existsSync(chromium.executablePath());
let t: AuthTestApp | undefined;
let owner: Agent;
let team = '';
let pool: BrowserPool | undefined;
afterEach(async () => {
  await pool?.close();
  pool = undefined;
  await t?.db.close();
  t = undefined;
});

// A pool whose Chromium isn't installed, without touching the real one.
const missingPool = () =>
  ({
    browser: () => Promise.reject(new BrowserUnavailable(CHROMIUM_MISSING, true)),
    status: () => 'not-installed',
    refresh: async () => 'not-installed',
    close: async () => {},
  }) as unknown as BrowserPool;

async function setUp(browserPool?: BrowserPool) {
  const app = await makeAuthApp(
    { RUNVEY_AI_FAKE: '1' },
    undefined,
    undefined,
    browserPool ? { browserPool } : {},
  );
  t = app;
  owner = request.agent(app.app);
  await owner
    .post('/api/auth/setup')
    .send({ setupCode: app.setupCode.value, ...OWNER })
    .expect(201);
  team = (await owner.post('/api/workspaces').send({ name: 'QA' }).expect(201)).body.id;
  await owner
    .post('/api/instance/ai/providers')
    .send({
      preset: 'anthropic',
      label: 'Claude',
      apiKey: 'k'.repeat(30),
      model: 'claude-opus-5-5',
    })
    .expect(201);
  return app;
}
const fake = () => t?.app.locals.aiFake as FakeProvider;
const rewrite = (body: Record<string, unknown>) =>
  owner
    .post('/api/ai/tools/rewrite')
    .set(WS, team)
    .send({ tone: 'neutral', targetLength: 'same', ...body });
const pdf = (body: Record<string, unknown> = {}) =>
  owner
    .post('/api/tools/pdf')
    .send({ html: '<p>Hi</p>', title: 'Release notes: v1/2', paper: 'a4', ...body });
const planted = () => ['Zq', 'Planted', '9911'].join('-');

describe('Content Rewriter', () => {
  it('returns the rewritten text', async () => {
    await setUp();
    const res = await rewrite({ text: 'Make this better.' }).expect(200);
    expect(res.body).toEqual({ text: 'This is the rewritten text from the test provider.' });
    fake().script('content-rewrite', '```text\nShorter words.\n```\n');
    expect((await rewrite({ text: 'Make this better.' }).expect(200)).body.text).toBe(
      'Shorter words.',
    );
  });

  it('tone and length are in the prompt', async () => {
    await setUp();
    await rewrite({ text: 'Make this better.', tone: 'formal', targetLength: 'shorter' }).expect(
      200,
    );
    const input = fake().lastInput;
    expect(input?.feature).toBe('content-rewrite');
    const sent = JSON.stringify(input?.messages);
    expect(sent).toContain('<text>');
    expect(sent).toContain('Tone: formal');
    expect(sent).toContain('Length: shorter');
  });

  it('over 8 KB is 400', async () => {
    await setUp();
    const res = await rewrite({ text: 'é'.repeat(4097) }).expect(400);
    expect(JSON.stringify(res.body)).toContain('The text is too long (at most 8 KB).');
    expect(fake().calls).toBe(0);
  });

  it('a secret in the text is redacted', async () => {
    await setUp();
    await owner
      .post('/api/environments')
      .set(WS, team)
      .send({ name: 'Prod', variables: [{ name: 'code', value: planted(), secret: true }] })
      .expect(201);
    await rewrite({ text: `The code is ${planted()}, keep it safe.` }).expect(200);
    expect(JSON.stringify(fake().lastInput)).not.toContain(planted());
  });

  it('AI unavailable gives the M4b error', async () => {
    await setUp();
    await owner.patch('/api/ai/settings').set(WS, team).send({ enabled: false }).expect(200);
    const res = await rewrite({ text: 'Make this better.' }).expect(403);
    expect(JSON.stringify(res.body)).toContain('ai_disabled');
  });
});

describe('PDF route', () => {
  it.skipIf(!hasChromium)(
    'returns a PDF to download',
    async () => {
      pool = new BrowserPool({
        guard: createNetGuard({
          blockPrivateNetworks: false,
          allowedPrivateHosts: [],
          maxResponseBytes: 1024 * 1024,
        }),
        sandbox: 'auto',
        logger: { info() {}, warn() {}, error() {} },
      });
      await setUp(pool);
      const res = await pdf()
        .buffer(true)
        .parse((r, done) => {
          const parts: Buffer[] = [];
          r.on('data', (c: Buffer) => parts.push(c));
          r.on('end', () => done(null, Buffer.concat(parts)));
        })
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="Release notes v1 2.pdf"',
      );
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    },
    30_000,
  );

  it('Chromium missing is 503', async () => {
    await setUp(missingPool());
    const res = await pdf().expect(503);
    expect(res.body.error.message).toBe(
      "PDF export needs the browser that Runvey runs tests with, and it isn't installed on this server.",
    );
  });

  it('the 11th request in a minute is 429', async () => {
    await setUp(missingPool());
    for (let i = 0; i < 10; i++) await pdf().expect(503);
    await pdf().expect(429);
  });

  it('a body over 2 MB is 413', async () => {
    await setUp(missingPool());
    await pdf({ html: 'a'.repeat(2_700_000) }).expect(413);
    const res = await pdf({ html: 'a'.repeat(2_200_000) }).expect(400);
    expect(JSON.stringify(res.body)).toContain('The document is too large (at most 2 MB).');
  });
});
