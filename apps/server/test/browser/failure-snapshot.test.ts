import { BrowserStepResult } from '@runvey/contracts';
import type { Page } from 'playwright-core';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { captureFailureSnapshot, maskFormValues } from '../../src/browser/failure-snapshot.ts';
import { MemoryScreenshots } from '../../src/browser/screenshot-sink.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebApp, type WebApp } from '../fixtures/web-app.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = 'Hunter2-Very-Secret';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});

let web: WebApp;
let pool: BrowserPool;
let t: AuthTestApp | undefined;
let owner: Agent;
beforeAll(async () => {
  web = await startWebApp();
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});
afterEach(async () => {
  await t?.db.close();
  t = undefined;
});

let n = 0;
async function runActions(actions: unknown[]) {
  const app = await makeAuthApp({}, undefined, undefined, {
    browserPool: pool,
    screenshots: new MemoryScreenshots(),
  });
  t = app;
  owner = (await setUpOwner(app)).agent;
  const environmentId = (
    await owner
      .post('/api/environments')
      .send({
        name: `Env ${++n}`,
        baseUrl: web.url,
        variables: [{ name: 'password', value: PASSWORD, secret: true }],
      })
      .expect(201)
  ).body.id;
  const id = (
    await owner
      .post('/api/workflows')
      .send({
        name: `Flow ${n}`,
        steps: [{ id: 'b1', name: 'Browser', type: 'browser', browser: { actions } }],
      })
      .expect(201)
  ).body.id;
  const runId = (
    await owner
      .post('/api/runs')
      .send({ target: { kind: 'workflow', id }, environmentId })
      .expect(202)
  ).body.runId;
  for (let i = 0; i < 1200; i++) {
    const res = await owner.get(`/api/runs/${runId}`).expect(200);
    if (FINAL.has(res.body.status)) return res.body;
    await sleep(25);
  }
  throw new Error('run did not finish');
}

describe('failure snapshot', () => {
  it('a failed click stores a snapshot', async () => {
    const run = await runActions([
      { type: 'navigate', url: `${web.url}/login` },
      { type: 'fill', selector: '#password', value: '{{password}}' },
      { type: 'fill', selector: '#email', value: 'ada@example.com' },
      { type: 'click', selector: '#missing', timeoutMs: 300 },
    ]);
    const snap: string = run.steps[0].browser.failureSnapshot;
    expect(snap).toContain('button "Sign in"');
    expect(snap).not.toContain(PASSWORD);
    expect(snap).not.toContain('ada@example.com');
    expect(JSON.stringify(run)).not.toContain(PASSWORD);
  }, 30_000);

  it('a passing step stores none', async () => {
    const run = await runActions([{ type: 'navigate', url: `${web.url}/login` }]);
    expect(run.steps[0].status).toBe('passed');
    expect(run.steps[0].browser).not.toHaveProperty('failureSnapshot');
  }, 30_000);

  it('known secrets are masked in it', async () => {
    const run = await runActions([
      { type: 'navigate', url: `${web.url}/login` },
      // A valid address, so the form submits; the page then shows it.
      { type: 'fill', selector: '#email', value: '{{password}}@example.com' },
      { type: 'click', selector: '#sign-in' },
      { type: 'waitForResponse', urlContains: '/api/login' },
      { type: 'waitForSelector', selector: '#out:has-text("Signed in")', timeoutMs: 5000 },
      { type: 'click', selector: '#missing', timeoutMs: 300 },
    ]);
    const snap: string = run.steps[0].browser.failureSnapshot;
    expect(snap).toContain('Signed in as [REDACTED]');
    expect(JSON.stringify(run)).not.toContain(PASSWORD);
  }, 30_000);

  it('the snapshot is capped at 24 KB', async () => {
    const page = { locator: () => ({ ariaSnapshot: async () => `- text: ${'x'.repeat(40_000)}` }) };
    const snap = await captureFailureSnapshot(page as unknown as Page);
    expect(Buffer.byteLength(snap ?? '')).toBeLessThanOrEqual(24 * 1024 + 40);
    expect(snap).toMatch(/truncated \d+ KB\]$/);
    const failing = {
      locator: () => ({ ariaSnapshot: async () => Promise.reject(new Error('gone')) }),
    };
    expect(await captureFailureSnapshot(failing as unknown as Page)).toBeUndefined();
  });

  it('form values are masked', () => {
    const snap = [
      '- textbox "Email": ada@example.com',
      '- searchbox "Search": my query',
      '- combobox "Plan": Pro plan',
      '- spinbutton "Seats": "12"',
      '- button "Sign in"',
      '- textbox "Empty"',
    ].join('\n');
    expect(maskFormValues(snap)).toBe(
      [
        '- textbox "Email": [REDACTED]',
        '- searchbox "Search": [REDACTED]',
        '- combobox "Plan": [REDACTED]',
        '- spinbutton "Seats": [REDACTED]',
        '- button "Sign in"',
        '- textbox "Empty"',
      ].join('\n'),
    );
  });

  it('runs stored before M4b read fine', () => {
    const old = {
      finalUrl: 'x',
      actions: [],
      network: [],
      networkDropped: 0,
      console: [],
      screenshots: [],
    };
    expect(BrowserStepResult.safeParse(old).success).toBe(true);
  });
});
