import type { Locator, Page } from '@playwright/test';
import { SIGN_IN_AT } from '../apps/server/test/fixtures/web-app.ts';
import {
  expect,
  expectNoSeriousA11yViolations,
  THEMES,
  test,
  useStoredTheme,
  watchCsp,
} from './fixtures.ts';
import { readState, writeState } from './state.ts';

// The M3a journey (spec §10), as the owner, on the instance the M1 and M2 journeys left: record a
// sign-in in the live view, review and save it, run it, see its actions and a screenshot, then
// heal a broken selector from its fallback.

test.describe.configure({ mode: 'serial' });
// Real Chromium on both ends: the page under test runs in Runvey's browser.
test.setTimeout(180_000);

const PASSWORD = 'correct-horse-7';
const idFrom = (url: string) => new URL(url).pathname.split('/').pop() as string;

// A click in the remote page at its own coordinates (1280×800), through the scaled live view.
async function clickAt(canvas: Locator, at: { x: number; y: number }) {
  const box = await canvas.boundingBox();
  if (!box) throw new Error('the live view has no box');
  await canvas.click({ position: { x: (at.x * box.width) / 1280, y: (at.y * box.height) / 800 } });
}

async function checkBothThemes(page: Page) {
  for (const theme of THEMES) {
    await page.evaluate((t) => window.localStorage.setItem('runvey.theme', t), theme);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
}

test('record a sign-in, save and run it, see its screenshots, and heal a selector', async ({
  page,
}) => {
  const { apiBase } = readState();
  const csp = watchCsp(page);
  const main = page.getByRole('main');
  await useStoredTheme(page, 'light');

  // 1. Tests → New test → Record in browser, on the fixture sign-in page.
  await page.goto('/tests');
  await main.getByRole('button', { name: 'New test' }).first().click();
  await page.getByRole('menuitem', { name: /^Record in browser/ }).click();
  await expect(page).toHaveURL(/\/tests\/record$/);
  await main.getByLabel('Start URL').fill(`${apiBase}/sign-in`);
  await main.getByRole('button', { name: 'Start recording' }).click();

  // 2. Click and type in the live view. The action list shows each action; the password as dots.
  const canvas = main.getByRole('region', { name: 'Live view' }).getByRole('img');
  await expect(canvas).toHaveAccessibleName(/^Live view of .*\/sign-in/, { timeout: 30_000 });
  const actions = main.getByRole('list', { name: 'Recorded actions' });
  await clickAt(canvas, SIGN_IN_AT.email);
  await page.keyboard.type('ada@example.com');
  await clickAt(canvas, SIGN_IN_AT.password);
  await page.keyboard.type(PASSWORD);
  await clickAt(canvas, SIGN_IN_AT.signIn);
  await expect(actions).toContainText('ada@example.com', { timeout: 15_000 });
  await expect(actions).toContainText('•');
  await expect(actions).not.toContainText(PASSWORD);
  await expect(actions.locator('li[data-action^="Click"]')).not.toHaveCount(0);
  await expect(canvas).toHaveAccessibleName(/\/welcome/, { timeout: 15_000 });
  // The long address under the picture must not widen it past its column or push the list away.
  await expect(actions).toBeInViewport();
  const box = await canvas.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );

  // 3. Stop, keep the proposed email and password variables and the URL check, take a picture
  //    when the step passes, then Save & run.
  await main.getByRole('button', { name: 'Stop recording' }).click();
  await expect(main.getByRole('heading', { name: 'Review the recording' })).toBeVisible();
  const stages = main.getByRole('list', { name: 'Review stages' });
  const next = main.getByRole('button', { name: 'Next' });
  const atStage = (name: string) =>
    expect(stages.locator('[aria-current="step"]')).toHaveText(name);
  await atStage('Name');
  await next.click();
  await atStage('Variables');
  await expect(main.getByRole('checkbox', { name: /email/i }).first()).toBeChecked();
  await expect(main.getByText('Set it in the environment as a secret.')).toBeVisible();
  await next.click();
  await atStage('Actions');
  const editor = main.getByRole('region', { name: 'Actions' });
  await editor.getByRole('tab', { name: 'Settings' }).click();
  await editor.getByLabel('Take a screenshot when the step passes').check();
  await next.click();
  await atStage('Extracts');
  await next.click();
  await atStage('Checks');
  await expect(main.getByRole('checkbox', { name: /The address is \/sign-in/ })).toBeChecked();
  await next.click();
  await atStage('Save');
  await main.getByRole('button', { name: 'Save & run' }).click();

  // 4. The run passes; run detail shows the step's actions and a screenshot that opens full size.
  await expect(page).toHaveURL(/\/runs\/[^/]+$/, { timeout: 15_000 });
  const firstRunId = idFrom(page.url());
  await expect(main.getByRole('region', { name: 'Run summary' })).toContainText('Passed', {
    timeout: 60_000,
  });
  const table = main.getByRole('table', { name: 'Actions' });
  await expect(table.getByRole('row', { name: /Passed Click/ }).first()).toBeVisible();
  await main.getByRole('tab', { name: /^Screenshots/ }).click();
  await main.getByRole('button', { name: /^Screenshot 1:/ }).click();
  const shot = page.getByRole('dialog', { name: /^Screenshot 1 of / });
  await expect(shot.getByRole('img')).toBeVisible();
  await expect
    .poll(() => shot.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await checkBothThemes(page);
  writeState({ browserRunId: firstRunId });

  // 5. Break the Sign in click's selector so only a fallback matches, and run again: it passes
  //    with "Fallback used", and Use this selector saves the fallback as the selector.
  await main.getByRole('link', { name: 'Workflow' }).first().click();
  await expect(page).toHaveURL(/\/tests\/[^/]+\?kind=workflow/);
  const step = main.getByRole('region', { name: /^Step 1 · / });
  const clicks = step.getByRole('button', { name: /^\d+ · Click/ });
  await clicks.last().click();
  await step.getByLabel('Selector').fill('#signed-in-button-that-is-gone');
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();
  await main.getByRole('button', { name: 'Run', exact: true }).click();
  await main
    .getByRole('region', { name: 'Run' })
    .getByRole('link', { name: /^Open run/ })
    .click();
  await expect(main.getByRole('region', { name: 'Run summary' })).toContainText('Passed', {
    timeout: 90_000,
  });
  const healed = main
    .getByRole('table', { name: 'Actions' })
    .getByRole('row')
    .filter({ hasText: 'Fallback used' });
  await expect(healed).toHaveCount(1);
  await healed.getByRole('button', { name: 'Use this selector' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Use this selector' }).click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText(
    'Saved the selector. Run it again to check.',
  );

  // 6. No Content-Security-Policy violations anywhere on the way.
  expect(csp).toEqual([]);
});
