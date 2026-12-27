import {
  expect,
  expectNoSeriousA11yViolations,
  PAGES,
  THEMES,
  test,
  useStoredTheme,
} from './fixtures.ts';
import { readState } from './state.ts';

for (const theme of THEMES) {
  for (const path of [...PAGES, '/apis/:id']) {
    test(`no serious a11y violations: ${path} (${theme})`, async ({ page }) => {
      await useStoredTheme(page, theme);
      await page.goto(path === '/apis/:id' ? `/apis/${readState().apiId}` : path);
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
