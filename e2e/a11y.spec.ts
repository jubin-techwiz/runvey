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
// its failed run. Home, Tests and Runs have data by now too.
const WITH_ID: Record<string, () => string> = {
  '/apis/:id': () => `/apis/${readState().apiId}`,
  '/tests/:id': () => `/tests/${readState().testId}`,
  '/runs/:id': () => `/runs/${readState().runId}`,
};

for (const theme of THEMES) {
  for (const path of [...PAGES, ...Object.keys(WITH_ID)]) {
    test(`no serious a11y violations: ${path} (${theme})`, async ({ page }) => {
      await useStoredTheme(page, theme);
      await page.goto(WITH_ID[path]?.() ?? path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    });
  }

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
