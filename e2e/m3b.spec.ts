import type { Locator, Page } from '@playwright/test';
import {
  expect,
  expectNoSeriousA11yViolations,
  THEMES,
  test,
  useStoredTheme,
  watchCsp,
} from './fixtures.ts';
import { writeState } from './state.ts';

// The M3b journey (spec §10), as the owner, on the instance the earlier journeys left (workspace
// QA, environment Local on the fixture API): reorder a workflow on the canvas, change it, see the
// run fail, restore the earlier version from History, and re-run from the failed step, which
// sends a file.

test.setTimeout(180_000);

const idFrom = (url: string) => new URL(url).pathname.split('/').pop() as string;

async function checkBothThemes(page: Page) {
  for (const theme of THEMES) {
    await page.evaluate((t) => window.localStorage.setItem('runvey.theme', t), theme);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
}

// Draws a line on the canvas from one box's bottom handle to another's top handle.
async function drawLine(page: Page, from: string, to: string) {
  const source = page.locator(`.react-flow__node[data-id="${from}"] .react-flow__handle.source`);
  const target = page.locator(`.react-flow__node[data-id="${to}"] .react-flow__handle.target`);
  await source.hover();
  await page.mouse.down();
  await target.hover();
  await target.hover({ position: { x: 2, y: 2 } });
  await page.mouse.up();
}

const stepNames = (list: Locator) =>
  list
    .getByRole('listitem')
    .evaluateAll((items) => items.map((li) => li.getAttribute('data-step-name')));

test('reorder on the canvas, restore from history and re-run from the failed step', async ({
  page,
}) => {
  const csp = watchCsp(page);
  const main = page.getByRole('main');
  await useStoredTheme(page, 'light');
  await page.goto('/tests');
  await expect(page.getByRole('heading', { level: 1, name: 'Tests' })).toBeVisible();

  // 1. A workflow through the API, in workspace QA: add a pet, read it back, upload a file.
  const workspaces = (await (await page.request.get('/api/workspaces')).json()) as {
    workspaces: { id: string; name: string }[];
  };
  const qa = workspaces.workspaces.find((w) => w.name === 'QA')?.id as string;
  const headers = { 'x-runvey-workspace': qa };
  const upload = await page.request.post('/api/request-files?filename=data.csv', {
    headers: { ...headers, 'content-type': 'text/csv' },
    data: Buffer.from('name,kind\nRex,dog\n'),
  });
  expect(upload.status()).toBe(201);
  const file = (await upload.json()) as { id: string; sizeBytes: number };
  const request = (method: string, url: string) => ({
    method,
    url,
    pathParams: {},
    query: {},
    headers: {},
  });
  const created = await page.request.post('/api/workflows', {
    headers,
    data: {
      name: 'Pet photo',
      steps: [
        {
          id: 'add',
          name: 'Add a pet',
          type: 'api',
          request: { ...request('POST', '/pets'), body: '{"name":"Bo"}' },
          assertions: [{ type: 'status', op: 'equals', expected: 201 }],
          extracts: [{ variable: 'petId', jsonPath: '$.id' }],
        },
        {
          id: 'get',
          name: 'Get the pet',
          type: 'api',
          request: request('GET', '/pets/{{petId}}'),
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        },
        {
          id: 'upload',
          name: 'Upload its file',
          type: 'api',
          request: {
            ...request('POST', '/upload'),
            form: {
              fields: [{ name: 'petId', value: '{{petId}}' }],
              files: [
                {
                  field: 'file',
                  fileId: file.id,
                  filename: 'data.csv',
                  contentType: 'text/csv',
                  sizeBytes: file.sizeBytes,
                },
              ],
            },
          },
          assertions: [
            {
              type: 'jsonpath',
              jsonPath: '$.files[0].filename',
              op: 'equals',
              expected: 'data.csv',
            },
          ],
        },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const workflowId = ((await created.json()) as { id: string }).id;

  // 2. Canvas view: a line from step 1 to step 3 puts Upload second; the list agrees. Then the
  //    box menu puts it back.
  await page.goto(`/tests/${workflowId}?kind=workflow&view=canvas`);
  const canvas = main.getByRole('region', { name: 'Workflow canvas' });
  await expect(canvas.getByRole('group', { name: /^Step 3: Upload its file/ })).toBeVisible();
  await drawLine(page, 'add', 'upload');
  await expect(canvas.getByRole('group', { name: /^Step 2: Upload its file/ })).toBeVisible();
  await main.getByRole('button', { name: 'List', exact: true }).click();
  const list = main.getByRole('list', { name: 'Steps' });
  await expect.poll(() => stepNames(list)).toEqual(['Add a pet', 'Upload its file', 'Get the pet']);
  await main.getByRole('button', { name: 'Canvas', exact: true }).click();
  await canvas.getByRole('button', { name: 'Actions for step 3, Get the pet' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(canvas.getByRole('group', { name: /^Step 2: Get the pet/ })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();
  writeState({ workflowId });

  // 3. In the inspector, step 2 now expects 201; save (version 2).
  await canvas
    .getByRole('group', { name: /^Step 2: Get the pet/ })
    .getByRole('button')
    .first()
    .click();
  const inspector = main.getByRole('complementary', { name: 'Step inspector' });
  await inspector.getByLabel('Assertion 1 expected').fill('201');
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();

  // 4. Run it: it fails at step 2.
  await main.getByRole('button', { name: 'Run', exact: true }).click();
  const bar = main.getByRole('region', { name: 'Run' });
  await expect(bar.getByRole('link', { name: 'Open run #1' })).toBeVisible();
  await expect(bar).toContainText('Failed');
  await expect(bar).toContainText('1 passed');

  // 5. History: compare version 1 with the current one, then restore it (version 3).
  await main.getByRole('tab', { name: 'History' }).click();
  const versions = main.getByRole('table', { name: 'Versions' });
  await versions.getByRole('button', { name: 'Version 1' }).click();
  await expect(main.getByRole('heading', { name: 'Version 1 ↔ current' })).toBeVisible();
  await expect(main.getByRole('region', { name: 'Read-only comparison' })).toBeVisible();
  await main.getByRole('button', { name: 'Restore this version' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore version 1' }).click();
  await expect(main.getByText('Restored version 1 as version 3.', { exact: false })).toBeVisible();
  await checkBothThemes(page);

  // 6. The failed run: re-run from step 2. It passes; step 1 is reused and step 3 sent the file.
  await main.getByRole('tab', { name: /Runs/ }).click();
  await main.getByRole('link', { name: '#1', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pet photo #1' })).toBeVisible();
  await main.getByRole('button', { name: 'Re-run from step 2' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pet photo #2' })).toBeVisible();
  const resumedRunId = idFrom(page.url());
  const summary = main.getByRole('region', { name: 'Run summary' });
  await expect(summary.getByText('Passed').first()).toBeVisible({ timeout: 30_000 });
  await expect(summary).toContainText('Continued from run #1 at step 2');
  const timeline = main.getByRole('list', { name: 'Steps' });
  await expect(timeline.getByRole('link', { name: 'Reused from run #1' })).toBeVisible();
  await timeline.getByRole('button', { name: /Upload its file/ }).click();
  await main.getByRole('tab', { name: 'Request' }).click();
  const form = main.getByRole('region', { name: 'Form sent' });
  await expect(form).toContainText('data.csv');
  await expect(form).toContainText('text/csv');
  writeState({ resumedRunId });
  await checkBothThemes(page);

  expect(csp).toEqual([]);
});
