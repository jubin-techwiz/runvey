import type { Page } from '@playwright/test';
import { expect, expectNoSeriousA11yViolations, test, useStoredTheme } from './fixtures.ts';
import { readState } from './state.ts';

// Layout checks a jsdom test can't make: content that is wider than its column. Uses the
// workflows the journeys left: M3a's recorded browser flow and M3b's API workflow.

async function workflowIds(page: Page): Promise<{ browser: string; api: string }> {
  const { browserRunId, workflowId } = readState();
  const list = (await (await page.request.get('/api/workspaces')).json()) as {
    workspaces: { id: string; name: string }[];
  };
  const qa = list.workspaces.find((w) => w.name === 'QA')?.id as string;
  const run = (await (
    await page.request.get(`/api/runs/${browserRunId}`, { headers: { 'x-runvey-workspace': qa } })
  ).json()) as { refId: string };
  return { browser: run.refId, api: workflowId as string };
}

// Every element inside stays within the box's right edge (1 px of rounding allowed).
const overflowing = (page: Page, name: string) =>
  page
    .getByRole('main')
    .getByRole('region', { name })
    .evaluate((box) => {
      const right = box.getBoundingClientRect().right + 1;
      return Array.from(box.querySelectorAll('*'))
        .filter((el) => el.getBoundingClientRect().right > right)
        .map((el) =>
          `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30) ?? ''}`.trim(),
        )
        .slice(0, 5);
    });

test("the canvas inspector's fields fit its column", async ({ page }) => {
  // Dark, where a wrong colour token has hidden text before.
  await useStoredTheme(page, 'dark');
  const ids = await workflowIds(page);
  for (const [id, stepName] of [
    [ids.browser, /^Step 1 · /],
    [ids.api, /^Step 1 · Add a pet/],
  ] as const) {
    await page.goto(`/tests/${id}?kind=workflow&view=canvas`);
    const canvas = page.getByRole('main').getByRole('region', { name: 'Workflow canvas' });
    await canvas
      .getByRole('group', { name: /^Step 1: / })
      .getByRole('button')
      .first()
      .click();
    const inspector = page.getByRole('main').getByRole('region', { name: stepName });
    await expect(inspector).toBeVisible();
    // The run line next to Run, and the inspector, pass axe (contrast included).
    await expectNoSeriousA11yViolations(page);
    const name = (await inspector.getAttribute('aria-label')) as string;
    for (const tab of ['Settings', 'Extract', 'Actions', 'Body', 'Headers']) {
      const trigger = inspector.getByRole('tab', { name: new RegExp(`^${tab}`) }).first();
      if ((await trigger.count()) === 0) continue;
      await trigger.click();
      expect(await overflowing(page, name), `${name}, ${tab} tab`).toEqual([]);
    }
  }
});
