import AxeBuilder from '@axe-core/playwright';
import { expect, PAGES, type Theme, test, useStoredTheme } from './fixtures.ts';

const THEMES: Theme[] = ['light', 'dark'];

for (const theme of THEMES) {
  for (const path of PAGES) {
    test(`no serious a11y violations: ${path} (${theme})`, async ({ page }) => {
      await useStoredTheme(page, theme);
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const blocking = results.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => ({
          id: v.id,
          impact: v.impact,
          targets: v.nodes.map((n) => n.target.join(' ')),
        }));
      expect(blocking).toEqual([]);
    });
  }
}
