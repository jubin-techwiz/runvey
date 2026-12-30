import {
  expect,
  expectNoSeriousA11yViolations,
  THEMES,
  test,
  useStoredTheme,
  watchCsp,
  watchErrors,
} from './fixtures.ts';
import { OWNER_STATE, readState, writeState } from './state.ts';

// Spec §10, M1 done when: sign in, create a workspace, import a spec, browse it and try an
// endpoint. Runs once, first, on a fresh instance; desktop only.
test('sign in, create a workspace, import a spec, browse it and try an endpoint', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { setupCode, apiBase } = readState();
  const csp = watchCsp(page);

  // 1. A fresh instance opens on setup; check it in both themes, then create the owner with
  //    the code from the server log.
  for (const theme of THEMES) {
    await useStoredTheme(page, theme);
    await page.goto('/');
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Set up Runvey' })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
  await page.getByLabel('Setup code').fill(setupCode);
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Display name').fill('Olive Owner');
  await page.getByLabel('Password').fill('a long e2e passphrase');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  // 2. Create workspace QA.
  const topBar = page.getByRole('banner').first();
  await topBar.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  const create = page.getByRole('dialog', { name: 'Create workspace' });
  await create.getByLabel('Name').fill('QA');
  await create.getByRole('button', { name: 'Create workspace' }).click();
  await expect(topBar.getByRole('button', { name: 'Workspace: QA' })).toBeVisible();

  // 3. Add environment Local pointing at the fixture API, and select it.
  await page.goto('/settings/environments');
  await page.getByRole('main').getByRole('button', { name: 'Add environment' }).first().click();
  const form = page.getByRole('form', { name: 'New environment' });
  await form.getByLabel('Name').fill('Local');
  await form.getByLabel('Base URL').fill(apiBase);
  await form.getByRole('button', { name: 'Create environment' }).click();
  await expect(page.getByRole('form', { name: 'Edit Local' })).toBeVisible();
  await topBar.getByRole('button', { name: /^Environment:/ }).click();
  await page.getByRole('menuitemradio', { name: /Local/ }).click();
  await expect(topBar.getByRole('button', { name: 'Environment: Local' })).toBeVisible();

  // 4. Import the fixture definition by URL.
  await page.getByRole('link', { name: 'Back to app' }).click();
  await page.goto('/apis');
  await page.getByRole('main').getByRole('button', { name: 'Import API' }).first().click();
  const importer = page.getByRole('dialog', { name: 'Import API' });
  await importer.getByLabel('Definition or docs URL').fill(`${apiBase}/openapi.json`);
  await importer.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Petstore' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 3 endpoints' })).toBeVisible();
  const apiId = new URL(page.url()).pathname.split('/').pop();
  expect(apiId).toBeTruthy();
  writeState({ apiId: apiId as string });

  // 5. Open GET /pets, try it, and see 200 with the body in the read-only viewer.
  // The response viewer starts without console errors.
  const errors = watchErrors(page);
  await page.getByRole('button', { name: 'GET /pets', exact: true }).click();
  const inspector = page.getByRole('complementary', { name: 'Endpoint GET /pets' });
  await expect(inspector.getByText('List pets')).toBeVisible();
  await inspector.getByRole('button', { name: 'Try this endpoint' }).click();
  await expect(page.getByLabel('URL')).toHaveValue('/pets');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('200 OK')).toBeVisible();
  const viewer = page.locator('.monaco-editor');
  await expect(viewer).toBeVisible();
  await expect(viewer).toContainText('Rex');
  expect(errors).toEqual([]);
  await expectNoSeriousA11yViolations(page);

  expect(csp).toEqual([]);
  await page.context().storageState({ path: OWNER_STATE });
});
