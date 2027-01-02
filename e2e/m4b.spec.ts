import type { Page } from '@playwright/test';
import { FIXED_SUMMARY } from './fixtures/ai-fake.ts';
import { qaApi } from './fixtures/runvey-api.ts';
import { expect, expectNoSeriousA11yViolations, THEMES, test, watchCsp } from './fixtures.ts';
import { readState, writeState } from './state.ts';

// The M4b journey (spec §10), as the owner, on the instance the earlier journeys left. The
// instance admin connects an AI provider (every provider is the scripted fake in e2e runs, see
// fixtures/ai-fake.ts). A schedule's run of a test fails; Explain this failure says why and its
// fix makes the re-run pass. A browser step fails on a selector that is gone; Fix with AI
// proposes one and the re-run passes. The ✦ panel answers a question about the run.
//
// The schedule runs by Run now, which never alerts: a fire on the clock takes real time, so the
// nightly schedule-fires spec covers the alert.

test.setTimeout(240_000);

type Action = { type: string; selector?: string; fallbackSelectors?: string[] };
type Step = { id: string; type: string; browser?: { actions: Action[] } };

async function checkBothThemes(page: Page) {
  for (const theme of THEMES) {
    await page.evaluate((t) => window.localStorage.setItem('runvey.theme', t), theme);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
}

test('connect AI, explain a failed scheduled run, fix a selector, and ask the panel', async ({
  page,
  request,
}) => {
  const csp = watchCsp(page);
  const main = page.getByRole('main');
  const { call } = await qaApi(request);

  // 1. Settings → AI → Add provider: a custom, OpenAI-compatible one. It becomes the default.
  await page.goto('/settings/ai');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await main.getByRole('button', { name: 'Add provider' }).first().click();
  const form = main.getByRole('form', { name: 'Add provider' });
  await form.getByLabel('Provider').selectOption('custom');
  await form.getByLabel('Name').fill('Journey model');
  await form.getByLabel('Base URL').fill('http://127.0.0.1:9/v1');
  await form.getByLabel('Model').fill('fake-model');
  await form.getByRole('button', { name: 'Save provider' }).click();
  await expect(main.getByRole('row', { name: /Journey model/ })).toBeVisible();
  await checkBothThemes(page);

  // 2. A test of GET /pets that expects 201 (the fixture answers 200), on a schedule. Run now.
  const apis = await call<{ apis: Array<{ id: string; method: string; path: string }> }>(
    'GET',
    '/apis',
  );
  const listPets = apis.apis.find((a) => a.method === 'GET' && a.path === '/pets');
  if (!listPets) throw new Error('The M1 journey should have imported GET /pets.');
  const created = await call<{ tests: Array<{ id: string }> }>('POST', '/tests/from-apis', {
    apiIds: [listPets.id],
  });
  const testId = created.tests[0]?.id as string;
  await call('PATCH', `/test-cases/${testId}`, {
    name: 'Pets answer 201',
    assertions: [{ type: 'status', op: 'equals', expected: 201 }],
  });
  const envs = await call<{ environments: Array<{ id: string; name: string }> }>(
    'GET',
    '/environments',
  );
  const local = envs.environments.find((e) => e.name === 'Local');
  const schedule = await call<{ id: string }>('POST', '/schedules', {
    name: 'Pets check',
    target: { kind: 'test-case', id: testId },
    environmentId: local?.id ?? null,
    cron: '0 9 * * 1-5',
    timezone: 'UTC',
    notify: { channelIds: [], on: 'state-change', afterFailures: 1 },
  });
  await page.goto(`/automation/schedules/${schedule.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Pets check' })).toBeVisible();
  await main.getByRole('button', { name: 'Run now' }).click();
  const history = main.getByRole('table', { name: 'History' });
  await expect(async () => {
    await page.reload();
    await expect(history).toContainText('Failed');
  }).toPass({ timeout: 60_000 });

  // 3. Open the run: Explain this failure shows the explanation; Apply saves the fix, and Run
  //    again passes.
  await history
    .getByRole('link', { name: /^Run #/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/runs\/[^/]+$/);
  const explainedRunId = new URL(page.url()).pathname.split('/').pop() as string;
  writeState({ explainedRunId });
  await main.getByRole('button', { name: 'Explain this failure' }).click();
  const why = main.getByRole('region', { name: 'Why it failed' });
  await expect(why).toContainText(FIXED_SUMMARY, { timeout: 30_000 });
  await expect(why).toContainText('Cause: the test');
  await checkBothThemes(page);
  // After the reloads, the saved explanation comes back at once.
  await main.getByRole('button', { name: 'Explain this failure' }).click();
  await expect(why).toContainText(FIXED_SUMMARY);
  await why.getByRole('button', { name: 'Apply' }).click();
  await expect(why.getByText('Saved the test.')).toBeVisible();
  const afterExplain = page.url();
  await why.getByRole('button', { name: 'Run again' }).click();
  await expect(page).not.toHaveURL(afterExplain, { timeout: 15_000 });
  await expect(main.getByRole('region', { name: 'Run summary' })).toContainText('Passed', {
    timeout: 60_000,
  });

  // 4. The recorded sign-in's Sign in click, pointed at an element that is gone and with no
  //    fallbacks, fails. Fix with AI → Use this selector → Run again passes.
  const browserRun = await call<{ refId: string }>('GET', `/runs/${readState().browserRunId}`);
  const workflow = await call<{ steps: Step[] }>('GET', `/workflows/${browserRun.refId}`);
  const steps = structuredClone(workflow.steps);
  const actions = steps.find((s) => s.type === 'browser')?.browser?.actions ?? [];
  const signIn = actions.findLast((a) => a.type === 'click');
  if (!signIn) throw new Error('The M3a journey should have recorded a Sign in click.');
  signIn.selector = '#sign-in-is-gone';
  signIn.fallbackSelectors = [];
  await call('PATCH', `/workflows/${browserRun.refId}`, { steps });
  const started = await call<{ runId: string }>('POST', '/runs', {
    target: { kind: 'workflow', id: browserRun.refId },
    environmentId: local?.id ?? null,
  });
  await page.goto(`/runs/${started.runId}`);
  await expect(main.getByRole('region', { name: 'Run summary' })).toContainText('Failed', {
    timeout: 90_000,
  });
  await checkBothThemes(page);
  await main.getByRole('button', { name: 'Fix with AI' }).first().click();
  const choices = main.getByRole('group', { name: /Other ways to find the element/ });
  await expect(choices.getByRole('radio', { name: /#sign-in/ }).first()).toBeVisible({
    timeout: 30_000,
  });
  await choices.getByRole('radio').first().check();
  await main.getByRole('button', { name: 'Use this selector' }).click();
  await expect(main.getByText(/^Saved as version \d+\.$/)).toBeVisible();
  const afterFix = page.url();
  await main.getByRole('button', { name: 'Run again' }).first().click();
  await expect(page).not.toHaveURL(afterFix, { timeout: 15_000 });
  await expect(main.getByRole('region', { name: 'Run summary' })).toContainText('Passed', {
    timeout: 90_000,
  });

  // 5. The ✦ panel on the explained run: the chip names it, and a question gets a streamed reply.
  await page.goto(`/runs/${explainedRunId}`);
  await page.getByRole('button', { name: 'AI assistant' }).click();
  const panel = page.getByRole('dialog', { name: 'AI assistant' });
  await expect(panel.getByText(/^About: Run #\d+ · Pets answer 201/)).toBeVisible();
  await panel.getByRole('textbox', { name: 'Ask the AI' }).fill('Why did this run fail?');
  await panel.getByRole('button', { name: 'Send' }).click();
  await expect(panel.getByRole('list', { name: 'Conversation' })).toContainText(
    'This is the test assistant.',
    { timeout: 30_000 },
  );
  await expectNoSeriousA11yViolations(page);

  expect(csp).toEqual([]);
});
