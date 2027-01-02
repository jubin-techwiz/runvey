import type { Page } from '@playwright/test';
import { ORDERS_DEFINITION, startOrdersServer } from './fixtures/api-server.ts';
import { qaApi } from './fixtures/runvey-api.ts';
import { expect, expectNoSeriousA11yViolations, test, watchCsp } from './fixtures.ts';
import { readState, writeState } from './state.ts';

// The M4a.5 journey (service environments spec §9), as the owner, on the instance the earlier
// journeys left: environment QA points the Petstore API and a second service, Orders, at their
// own hosts and names the shop web app; a suite of both APIs and a browser workflow passes there.
// A duplicate renamed Staging with Orders on a dead port fails only the Orders member; with no URL
// for Orders at all, the suite page says so before anything runs.

test.setTimeout(240_000);

// Nothing listens on port 1, so a request there fails at once.
const DEAD = 'http://127.0.0.1:1';

async function pickEnvironment(page: Page, name: string) {
  const topBar = page.getByRole('banner').first();
  await topBar.getByRole('button', { name: /^Environment:/ }).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
  await expect(topBar.getByRole('button', { name: `Environment: ${name}` })).toBeVisible();
}

test('one environment reaches every service, and says what it lacks', async ({ page, request }) => {
  const csp = watchCsp(page);
  const main = page.getByRole('main');
  const { apiBase } = readState();
  const orders = await startOrdersServer();
  try {
    // 0. The Orders service, imported from a definition that names no server; a test of each
    //    API; a browser workflow that opens the shop by its web app name; a suite of all three.
    const { call } = await qaApi(request);
    await call('POST', '/imports', { content: ORDERS_DEFINITION, fileName: 'orders.json' });
    const apis = await call<{ apis: Array<{ id: string; method: string; path: string }> }>(
      'GET',
      '/apis',
    );
    const endpoint = (p: string) => {
      const found = apis.apis.find((a) => a.method === 'GET' && a.path === p);
      if (!found) throw new Error(`GET ${p} should have been imported.`);
      return found.id;
    };
    const created = await call<{ tests: Array<{ id: string; name: string }> }>(
      'POST',
      '/tests/from-apis',
      { apiIds: [endpoint('/pets'), endpoint('/orders')] },
    );
    const [pets, ordersTest] = created.tests;
    if (!pets || !ordersTest) throw new Error('Expected a test for each endpoint.');
    const workflow = await call<{ id: string; name: string }>('POST', '/workflows', {
      name: 'Open the help centre',
      description: '',
      tags: [],
      environmentId: null,
      variables: [],
      steps: [
        {
          id: 'help',
          name: 'Help centre',
          type: 'browser',
          enabled: true,
          continueOnFailure: false,
          browser: {
            settings: {},
            actions: [
              { type: 'navigate', url: '{{shop}}/help' },
              { type: 'waitForSelector', selector: 'h1' },
            ],
            extracts: [],
          },
        },
      ],
    });
    const suite = await call<{ id: string }>('POST', '/suites', {
      name: 'Shop services',
      members: [
        { kind: 'test-case', id: pets.id },
        { kind: 'test-case', id: ordersTest.id },
        { kind: 'workflow', id: workflow.id },
      ],
    });
    writeState({ servicesSuiteId: suite.id });

    // 1. Environment QA: no fallback, each API at its own host, and the shop web app.
    await page.goto('/settings/environments');
    await main.getByRole('button', { name: 'Add environment' }).first().click();
    const form = page.getByRole('form', { name: 'New environment' });
    await form.getByLabel('Name', { exact: true }).fill('QA');
    await form.getByLabel('Petstore base URL').fill(apiBase);
    await form.getByLabel('Orders base URL').fill(orders.url);
    await form.getByRole('button', { name: 'Add web app' }).click();
    await form.getByLabel('Web app 1 name').fill('shop');
    await form.getByLabel('Web app 1 URL').fill(apiBase);
    await form.getByRole('button', { name: 'Create environment' }).click();
    const qa = page.getByRole('form', { name: 'Edit QA' });
    await expect(qa).toBeVisible();
    await expect(page).toHaveURL(/[?&]env=/);
    const qaId = new URL(page.url()).searchParams.get('env') ?? '';
    await expect(
      main.getByRole('table', { name: 'Where each API and web app points' }),
    ).toContainText('127.0.0.1');

    // 2. On QA the suite page warns of nothing, and every member passes.
    await pickEnvironment(page, 'QA');
    await page.goto(`/tests/${suite.id}?kind=suite`);
    await expect(page.getByRole('heading', { level: 1, name: 'Shop services' })).toBeVisible();
    await expect(
      main.getByText("Every member runs on the suite's environment", { exact: false }),
    ).toBeVisible();
    const member = (name: string) => main.locator(`[data-member-name="${name}"]`);
    await main.getByRole('button', { name: 'Run', exact: true }).click();
    for (const name of [pets.name, ordersTest.name, workflow.name])
      await expect(member(name)).toContainText('Passed', { timeout: 90_000 });
    await expect(main.getByRole('status', { name: /is missing|needs an environment/ })).toHaveCount(
      0,
    );

    // 3. Duplicate QA, rename the copy Staging and point Orders at a dead port: the URL is set,
    //    so nothing is missing, but the run fails the Orders member only.
    await page.goto(`/settings/environments?env=${qaId}`);
    await expect(qa).toBeVisible();
    await qa.getByRole('button', { name: 'Duplicate' }).click();
    const copy = page.getByRole('form', { name: 'Edit QA copy' });
    await expect(copy).toBeVisible();
    await copy.getByLabel('Name', { exact: true }).fill('Staging');
    await copy.getByLabel('Orders base URL').fill(DEAD);
    await copy.getByRole('button', { name: 'Save changes' }).click();
    const staging = page.getByRole('form', { name: 'Edit Staging' });
    await expect(page.getByText('Environment saved').first()).toBeVisible();
    const stagingId = new URL(page.url()).searchParams.get('env') ?? '';
    writeState({ stagingEnvironmentId: stagingId });

    await pickEnvironment(page, 'Staging');
    await page.goto(`/tests/${suite.id}?kind=suite`);
    await expect(page.getByRole('heading', { level: 1, name: 'Shop services' })).toBeVisible();
    await main.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(member(ordersTest.name)).toContainText('Failed', { timeout: 90_000 });
    await expect(member(pets.name)).toContainText('Passed', { timeout: 90_000 });
    await expect(member(workflow.name)).toContainText('Passed', { timeout: 90_000 });
    await expect(main.getByRole('status', { name: /is missing/ })).toHaveCount(0);

    // 4. With no URL for Orders and no fallback, the suite page says so before anything runs.
    await page.goto(`/settings/environments?env=${stagingId}`);
    await expect(staging).toBeVisible();
    await staging.getByLabel('Orders base URL').fill('');
    await staging.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Environment saved').first()).toBeVisible();
    await page.goto(`/tests/${suite.id}?kind=suite`);
    await expect(
      main.getByText('Staging has no URL for Orders, so 1 request will fail.'),
    ).toBeVisible();
    await expect(main.getByRole('button', { name: 'Run', exact: true })).toBeEnabled();
    await expectNoSeriousA11yViolations(page);

    // The page checks that follow expect the environment the earlier journeys picked.
    await pickEnvironment(page, 'Local');
  } finally {
    await orders.close();
  }
  expect(csp).toEqual([]);
});
