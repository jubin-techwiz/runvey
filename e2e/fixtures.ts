import { test as base, expect, type Page } from '@playwright/test';

export type Theme = 'light' | 'dark';

export const PAGES = [
  '/',
  '/runs',
  '/tests',
  '/apis',
  '/automation',
  '/settings',
  '/help',
  '/tools/diff-studio',
];

// Sets the stored theme before any page script runs, as a returning user would have it.
export async function useStoredTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((t) => window.localStorage.setItem('runvey.theme', t), theme);
}

export const test = base;
export { expect };
