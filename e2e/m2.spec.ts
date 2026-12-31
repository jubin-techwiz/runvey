import type { Page } from '@playwright/test';
import {
  expect,
  expectNoSeriousA11yViolations,
  THEMES,
  test,
  watchCsp,
  watchErrors,
} from './fixtures.ts';
import { writeState } from './state.ts';

// Checks the page in both themes. The theme is stored, so this reloads: call it once a page's
// own steps are done.
async function checkBothThemes(page: Page): Promise<void> {
  for (const theme of THEMES) {
    await page.evaluate((t) => window.localStorage.setItem('runvey.theme', t), theme);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
}

const idFrom = (url: string) => new URL(url).pathname.split('/').pop() as string;

// Spec §8, by M2: create a test from an endpoint, run it, see why it failed; a workflow passes a
// value from one request to the next; Runs and Home show the result. Runs once, after the M1
// journey (its owner, workspace QA, environment Local and the imported Petstore); desktop only.
test('create a test from an endpoint, run it, see why it failed, and chain a workflow', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const csp = watchCsp(page);
  const errors = watchErrors(page);
  const main = page.getByRole('main');

  // 1. Tests → New test → From an API: GET /pets. The test opens; run it, and it passes.
  await page.goto('/tests');
  await expect(page.getByRole('heading', { level: 1, name: 'Tests' })).toBeVisible();
  await main.getByRole('button', { name: 'New test' }).first().click();
  await page.getByRole('menuitem', { name: /From an API/ }).click();
  const picker = page.getByRole('dialog', { name: 'Create tests from an API' });
  await picker.getByRole('checkbox', { name: 'GET /pets', exact: true }).check();
  await picker.getByRole('button', { name: 'Create 1 test' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'listPets' })).toBeVisible();
  const testId = idFrom(page.url());
  await main.getByRole('button', { name: 'Run', exact: true }).click();
  const lastRun = main.getByRole('region', { name: 'Last run' });
  await expect(lastRun.getByRole('link', { name: 'Open run #1' })).toBeVisible();
  await expect(lastRun).toContainText('Passed');

  // 2. Check the first pet's name for "Rexx" instead, and run it: it fails. The run opens on the
  //    failing step, with expected Rexx against actual Rex.
  await main.getByLabel('Assertion 1 check').selectOption('jsonpath');
  await main.getByLabel('Assertion 1 JSONPath').fill('$[0].name');
  await main.getByLabel('Assertion 1 operator').selectOption('equals');
  await main.getByLabel('Assertion 1 expected').fill('Rexx');
  await main.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(lastRun.getByRole('link', { name: 'Open run #2' })).toBeVisible();
  await expect(lastRun).toContainText('Failed');
  await checkBothThemes(page);

  await page.goto(`/tests/${testId}?kind=test-case`);
  await main.getByRole('tab', { name: /Runs/ }).click();
  await main
    .getByRole('table', { name: 'Runs of this test' })
    .getByRole('link', { name: '#2' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'listPets #2' })).toBeVisible();
  const runId = idFrom(page.url());
  await expect(
    main.getByRole('region', { name: 'Run summary' }).getByText('Failed').first(),
  ).toBeVisible();
  const timeline = main.getByRole('list', { name: 'Steps' });
  await expect(timeline.locator('[aria-current="true"]')).toHaveCount(1);
  const failing = main
    .getByRole('table', { name: 'Assertions' })
    .getByRole('row')
    .filter({ hasText: '$[0].name' });
  // Result, assertion, expected, actual (the actual cell adds a line on why).
  await expect(failing.getByRole('cell').nth(2)).toHaveText('Rexx');
  await expect(failing.getByRole('cell').nth(3)).toHaveText(/^Rex(?!x)/);
  await expect(failing).toContainText('Failed');
  // The response opens in the read-only viewer, which starts without console errors.
  await main.getByRole('tab', { name: 'Response' }).click();
  await expect(main.locator('.monaco-editor')).toContainText('Rex');
  expect(errors).toEqual([]);
  writeState({ testId, runId });
  await checkBothThemes(page);

  // 3. A workflow: POST /pets extracts petId from $.id, then GET /pets/{{petId}}. Run it from the
  //    editor; the run bar shows both steps passing as they go.
  await page.goto('/tests');
  await main.getByRole('button', { name: 'New test' }).first().click();
  await page.getByRole('menuitem', { name: /^Workflow/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled workflow' })).toBeVisible();

  await main.getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('menuitem', { name: 'API request' }).click();
  const first = main.getByRole('region', { name: /^Step 1 · / });
  await first.getByLabel('Step name').fill('Add a pet');
  await first.getByLabel('Endpoint').selectOption({ label: 'POST /pets' });
  await expect(first.getByLabel('Method')).toHaveValue('POST');
  await first.getByRole('tab', { name: 'Body' }).click();
  await first.getByRole('radio', { name: 'Text' }).check();
  await first.getByLabel('Text body').fill('{"name":"Bo"}');
  await first.getByLabel('Assertion 1 expected').fill('201');
  await first.getByRole('tab', { name: /Extracts/ }).click();
  await first.getByRole('button', { name: 'Add extract' }).click();
  await first.getByLabel('Extract 1 variable').fill('petId');
  await first.getByLabel('Extract 1 JSONPath').fill('$.id');

  await main.getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('menuitem', { name: 'API request' }).click();
  const second = main.getByRole('region', { name: /^Step 2 · / });
  await second.getByLabel('Step name').fill('Get the pet');
  await second.getByLabel('URL').fill('/pets/{{petId}}');

  await main.getByRole('button', { name: 'Save' }).click();
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();
  await main.getByRole('button', { name: 'Run', exact: true }).click();
  const bar = main.getByRole('region', { name: 'Run' });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('link', { name: 'Open run #1' })).toBeVisible();
  await expect(bar).toContainText('2 passed');
  const steps = main.getByRole('list', { name: 'Steps' });
  await expect(steps.getByText('Passed')).toHaveCount(2);
  await checkBothThemes(page);

  // 4. Runs lists all three runs; filtering by Failed leaves one.
  await page.goto('/runs');
  const runs = main.getByRole('table', { name: 'Runs' });
  await expect(runs.locator('tbody tr')).toHaveCount(3);
  await main.getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Failed' }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/status=failed/);
  await expect(runs.locator('tbody tr')).toHaveCount(1);
  await expect(runs.locator('tbody tr')).toContainText('listPets');
  await checkBothThemes(page);

  // 5. Home lists the failed run under Needs attention. (A reload counts as a new visit, so the
  //    theme checks come after.)
  await page.goto('/');
  const attention = main.getByRole('region', { name: 'Needs attention' });
  await expect(attention.getByRole('link', { name: /listPets/ })).toBeVisible();
  await expect(attention).toContainText('1 new failure');
  await checkBothThemes(page);

  // 6. No Content-Security-Policy violations anywhere on the way.
  expect(csp).toEqual([]);
});
