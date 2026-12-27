import { expect, PAGES, test, useStoredTheme } from './fixtures.ts';

test('theme applies before first paint', async ({ page }) => {
  await useStoredTheme(page, 'dark');
  // With the app bundle blocked, only the inline pre-paint script can set the theme,
  // and the CSP only lets it run if its hash matches.
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
});

test('no content security policy violations', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text()))
      violations.push(msg.text());
  });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
  }
  expect(violations).toEqual([]);
});

test('command palette by keyboard', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === 'chromium-mobile',
    'keyboard shortcut journey is desktop-only',
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+K');
  const dialog = page.getByRole('dialog', { name: 'Search Runvey' });
  await expect(dialog).toBeVisible();
  await page.keyboard.type('runs');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/runs$/);
  await expect(dialog).toBeHidden();
});

test('deep link reload', async ({ page }) => {
  await page.goto('/tools/diff-studio');
  await expect(page.getByRole('heading', { name: 'Diff Studio is coming soon' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Diff Studio is coming soon' })).toBeVisible();
});

test('api 404 is json', async ({ request }) => {
  const res = await request.get('/api/nope');
  expect(res.status()).toBe(404);
  expect(res.headers()['content-type']).toContain('application/json');
  expect((await res.json()).error.code).toBe('NOT_FOUND');
});

test('mobile drawer navigation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'mobile only');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await page.getByRole('button', { name: 'Menu' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  for (const name of ['Home', 'Runs', 'Tests', 'APIs', 'Automation', 'Settings']) {
    await expect(drawer.getByRole('link', { name, exact: true })).toBeVisible();
  }
  const tests = drawer.getByRole('link', { name: 'Tests', exact: true });
  for (let i = 0; i < 12 && !(await tests.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(tests).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tests$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tests' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('top bar fits on one row at phone width', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'mobile only');
  await page.goto('/');
  const header = page.getByRole('banner');
  const box = await header.boundingBox();
  if (!box) throw new Error('no header');
  for (const control of await header.locator('button:visible').all()) {
    const b = await control.boundingBox();
    if (!b) continue;
    expect(b.y).toBeGreaterThanOrEqual(box.y);
    expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
});

test('focus returns to Menu after the drawer closes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', 'mobile only');
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(menu).toBeFocused();
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('reduced motion respected', async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name === 'chromium-mobile',
      'keyboard shortcut journey is desktop-only',
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+J');
    const panel = page.getByRole('dialog', { name: 'AI assistant' });
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
    expect(await panel.evaluate((el) => getComputedStyle(el).animationDuration)).toBe('0s');
  });
});
