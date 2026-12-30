import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { MemoryScreenshots } from '../../src/browser/screenshot-sink.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebApp, type WebApp } from '../fixtures/web-app.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

// A browser action whose {{variable}} has no value, or whose secret isn't for this page's host,
// fails at that action with a message that says what to fix, instead of typing empty text and
// failing later on a timeout.

type Agent = ReturnType<typeof request.agent>;
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});

let web: WebApp;
let pool: BrowserPool;
beforeAll(async () => {
  web = await startWebApp();
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});

describe('missing and withheld values in browser actions', () => {
  let t: AuthTestApp;
  let owner: Agent;
  afterEach(async () => {
    await t?.db.close();
  });
  const setUp = async () => {
    t = await makeAuthApp({}, undefined, undefined, {
      browserPool: pool,
      screenshots: new MemoryScreenshots(),
    });
    owner = (await setUpOwner(t)).agent;
  };
  const signInFlow = async () =>
    (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Sign in',
          steps: [
            {
              id: 'b1',
              name: 'Sign in',
              type: 'browser',
              browser: {
                actions: [
                  { type: 'navigate', url: `${web.url}/sign-in` },
                  // A fallback selector too: a missing value is not something the ladder heals.
                  {
                    type: 'fill',
                    selector: '#password',
                    fallbackSelectors: ['[name=password]'],
                    value: '{{password}}',
                  },
                  { type: 'click', selector: '#sign-in' },
                  { type: 'waitForSelector', selector: 'h1:has-text("Welcome back")' },
                ],
              },
            },
          ],
        })
        .expect(201)
    ).body.id as string;
  const environment = async (baseUrl: string, password?: string) =>
    (
      await owner
        .post('/api/environments')
        .send({
          name: 'Test env',
          baseUrl,
          variables: password ? [{ name: 'password', value: password, secret: true }] : [],
        })
        .expect(201)
    ).body.id as string;
  const run = async (id: string, extra: Record<string, unknown> = {}) => {
    const runId = (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'workflow', id }, ...extra })
        .expect(202)
    ).body.runId as string;
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${runId}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error('the run did not finish');
  };
  const statuses = (step: { browser: { actions: { status: string }[] } }) =>
    step.browser.actions.map((a) => a.status);

  it('a fill whose variable has no value fails there, naming it', async () => {
    await setUp();
    const body = await run(await signInFlow());
    const [step] = body.steps;
    expect(step.status).toBe('failed');
    expect(step.error).toBe(
      "Action #2 (fill) failed: {{password}} has no value. Define it in the environment or in the workflow's variables.",
    );
    expect(statuses(step)).toEqual(['passed', 'failed', 'skipped', 'skipped']);
    expect(step.durationMs).toBeLessThan(5000);
  });

  it('a secret withheld from a page host fails the action that would type it', async () => {
    await setUp();
    const environmentId = await environment('https://elsewhere.example', 'Hunter2-Very-Secret');
    const body = await run(await signInFlow(), { environmentId });
    const [step] = body.steps;
    const host = new URL(web.url).host;
    expect(step.status).toBe('failed');
    expect(step.error).toBe(
      `Action #2 (fill) failed: {{password}} wasn't typed: ${host} isn't one of Test env's hosts. Add it under Trusted hosts.`,
    );
    expect(statuses(step)).toEqual(['passed', 'failed', 'skipped', 'skipped']);
  });

  it('a value that is present types as before', async () => {
    await setUp();
    const environmentId = await environment(web.url, 'Hunter2-Very-Secret');
    const body = await run(await signInFlow(), { environmentId });
    expect(body.status).toBe('passed');
    expect(statuses(body.steps[0])).toEqual(['passed', 'passed', 'passed', 'passed']);
  });
});
