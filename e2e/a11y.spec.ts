import {
  expect,
  expectNoSeriousA11yViolations,
  PAGES,
  THEMES,
  test,
  useStoredTheme,
} from './fixtures.ts';
import { readState } from './state.ts';

// Pages with an id, filled from what the journeys left: the imported API, the M2 test case and
// its failed run, the M3a run of a browser step, the M3b workflow and its resumed run, and the
// M4a schedule (Automation's Schedules tab is in PAGES; its other tabs are here), and the M4a.5
// environment and suite, and M4b's AI settings and explained run. Home, Tests and Runs have
// data by now too.
const WITH_ID: Record<string, () => string> = {
  '/apis/:id': () => `/apis/${readState().apiId}`,
  '/tests/:id': () => `/tests/${readState().testId}`,
  '/runs/:id': () => `/runs/${readState().runId}`,
  '/runs/:browserRunId': () => `/runs/${readState().browserRunId}`,
  '/tests/:workflowId?view=canvas': () =>
    `/tests/${readState().workflowId}?kind=workflow&view=canvas`,
  '/runs/:resumedRunId': () => `/runs/${readState().resumedRunId}`,
  '/automation?tab=alerts': () => '/automation?tab=alerts',
  '/automation?tab=ci': () => '/automation?tab=ci',
  '/automation/schedules/:id': () => `/automation/schedules/${readState().scheduleId}`,
  '/automation/schedules/new': () => '/automation/schedules/new',
  // M4a.5: Staging's form with its API rows and web app, and the suite page warning it lacks Orders.
  '/settings/environments?env=:staging': () =>
    `/settings/environments?env=${readState().stagingEnvironmentId}`,
  '/tests/:servicesSuiteId?kind=suite': () => `/tests/${readState().servicesSuiteId}?kind=suite`,
  // M4b: Settings → AI with the journey's provider, and the run AI explained.
  '/settings/ai': () => '/settings/ai',
  '/runs/:explainedRunId': () => `/runs/${readState().explainedRunId}`,
};

for (const theme of THEMES) {
  for (const path of [...PAGES, '/tests/record', ...Object.keys(WITH_ID)]) {
    test(`no serious a11y violations: ${path} (${theme})`, async ({ page }) => {
      await useStoredTheme(page, theme);
      await page.goto(WITH_ID[path]?.() ?? path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    });
  }

  // An off step is shown muted on the canvas; its text must stay readable.
  test(`no serious a11y violations: canvas with a step off (${theme})`, async ({ page }) => {
    await useStoredTheme(page, theme);
    await page.goto(`/tests/${readState().workflowId}?kind=workflow&view=canvas`);
    const canvas = page.getByRole('region', { name: 'Workflow canvas' });
    await canvas.getByRole('switch', { name: 'Step 1 on' }).click();
    await expect(canvas.locator('[data-off="true"]')).toHaveCount(1);
    await expectNoSeriousA11yViolations(page);
  });

  test(`no serious a11y violations: workflow History tab (${theme})`, async ({ page }) => {
    await useStoredTheme(page, theme);
    await page.goto(`/tests/${readState().workflowId}?kind=workflow`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('main').getByRole('tab', { name: 'History' }).click();
    await expect(page.getByRole('table', { name: 'Versions' })).toBeVisible();
    // The diff loads on demand: scan it too, not only the page around it.
    await expect(page.locator('.monaco-diff-editor .view-lines').first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  // The ✦ panel over a run page, with the chip and its actions.
  test(`no serious a11y violations: AI panel on a run (${theme})`, async ({ page }) => {
    await useStoredTheme(page, theme);
    await page.goto(`/runs/${readState().explainedRunId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'AI assistant' }).click();
    await expect(page.getByRole('dialog', { name: 'AI assistant' })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test.describe('signed out', () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test(`no serious a11y violations: /login (${theme})`, async ({ page }) => {
      await useStoredTheme(page, theme);
      await page.goto('/login');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Sign in to Runvey' }),
      ).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    });
  });
}
