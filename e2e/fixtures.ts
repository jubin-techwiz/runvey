import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';

export type Theme = 'light' | 'dark';
export const THEMES: Theme[] = ['light', 'dark'];

// Signed-in pages every spec visits (the journey has set up the instance by then).
export const PAGES = [
  '/',
  '/runs',
  '/tests',
  '/apis',
  '/automation',
  '/settings/profile',
  '/settings/members',
  '/settings/environments',
  '/help',
  '/tools/diff-studio',
];

// Sets the stored theme before any page script runs, as a returning user would have it.
export async function useStoredTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((t) => window.localStorage.setItem('runvey.theme', t), theme);
}

// WCAG 2.2 AA: serious and critical violations fail the test.
export async function expectNoSeriousA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(' ')) }));
  expect(blocking).toEqual([]);
}

// Collects Content-Security-Policy violations reported in the console.
export function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text()))
      violations.push(msg.text());
  });
  return violations;
}

export const test = base;
export { expect };
