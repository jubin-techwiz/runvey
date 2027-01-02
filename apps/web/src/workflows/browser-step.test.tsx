import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const stamps = { createdAt: '2026-12-27T09:00:00.000Z', updatedAt: '2026-12-27T09:00:00.000Z' };
const DEFAULT_SETTINGS = {
  waitUntil: 'load',
  captureScreenshotOnSuccess: false,
  recordNetwork: true,
  serviceWorkers: 'block',
  continueOnActionFailure: false,
  pacing: 'smart',
  highlightActions: true,
  captureActionScreenshots: false,
};

const browserStep = {
  id: 'b1',
  name: 'Buy as a guest',
  type: 'browser',
  enabled: true,
  continueOnFailure: false,
  browser: {
    settings: DEFAULT_SETTINGS,
    actions: [
      { type: 'navigate', url: 'https://shop.example/cart' },
      {
        type: 'click',
        selector: 'role=button[name="Pay now"]',
        fallbackSelectors: ['[data-test="pay"]'],
      },
      { type: 'fill', selector: '#email', value: '{{email}}' },
    ],
    extracts: [],
  },
};

const WORKFLOW = {
  id: 'w1',
  name: 'Guest checkout',
  description: '',
  tags: [],
  version: 1,
  lastChange: null,
  environmentId: null,
  variables: [],
  steps: [browserStep],
  ...stamps,
};

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
    'PATCH /api/workflows/w1': (call) => ({
      body: { ...WORKFLOW, ...(call.body as object), updatedAt: '2026-12-27T09:30:00.000Z' },
    }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
    ...extra,
  });
}

const patches = (api: ReturnType<typeof server>) => api.calls.filter((c) => c.method === 'PATCH');
const saved = (api: ReturnType<typeof server>) =>
  patches(api).at(-1)?.body as { steps: Record<string, unknown>[] };
const inspector = (name: RegExp) => within(main()).getByRole('region', { name });
const actionsList = (region: HTMLElement) => within(region).getByRole('list', { name: 'Actions' });
const actionLabels = (region: HTMLElement) =>
  within(actionsList(region))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('data-action'));

async function openStep(name = 'Buy as a guest') {
  const u = userEvent.setup();
  await u.click(await within(main()).findByRole('button', { name }));
  return { u, region: inspector(new RegExp(`^Step \\d+ · ${name}`)) };
}

describe('browser step editor', () => {
  it('add a browser step, add actions, reorder and save', async () => {
    const api = server({
      'GET /api/workflows/w1': () => ({ body: { ...WORKFLOW, steps: [] } }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Add step' }));
    await u.click(await screen.findByRole('menuitem', { name: /Browser/ }));
    const region = inspector(/^Step 1 · Browser/);
    expect(actionLabels(region)).toEqual(['Go to {{baseUrl}}']);
    expect(within(main()).getByText('1 action · ends at {{baseUrl}}')).toBeInTheDocument();

    await u.click(within(region).getByRole('button', { name: 'Add action' }));
    await u.type(within(region).getByLabelText('Selector'), 'role=button[[name="Pay now"]');
    await u.click(within(region).getByRole('button', { name: 'Add action' }));
    await u.selectOptions(within(region).getByLabelText('Action'), 'fill');
    await u.type(within(region).getByLabelText('Selector'), '#email');
    await u.type(within(region).getByLabelText('Value'), 'pat@example.com');
    await u.click(within(region).getByRole('button', { name: 'Move action 3 up' }));
    expect(actionLabels(region)).toEqual([
      'Go to {{baseUrl}}',
      'Fill #email',
      'Click role=button[name="Pay now"]',
    ]);

    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    expect(saved(api).steps).toEqual([
      {
        id: expect.any(String),
        name: 'Browser',
        type: 'browser',
        enabled: true,
        continueOnFailure: false,
        browser: {
          settings: DEFAULT_SETTINGS,
          actions: [
            { type: 'navigate', url: '{{baseUrl}}' },
            { type: 'fill', selector: '#email', value: 'pat@example.com' },
            { type: 'click', selector: 'role=button[name="Pay now"]' },
          ],
          extracts: [],
        },
      },
    ]);
  });

  it('fallback selectors are edited one per line, at most 5', async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    await u.click(within(region).getByRole('button', { name: /^2 · Click/ }));
    expect(within(region).getByText('Fallback selectors · 1 of 5')).toBeInTheDocument();
    expect(within(region).getByLabelText('Fallback 1')).toHaveValue('[data-test="pay"]');
    for (const sel of ['#pay', 'text="Pay now"', '', 'form button']) {
      await u.click(within(region).getByRole('button', { name: 'Add fallback' }));
      const inputs = within(region).getAllByLabelText(/^Fallback \d$/);
      if (sel) await u.type(inputs.at(-1) as HTMLElement, sel);
    }
    expect(within(region).getByText('Fallback selectors · 5 of 5')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Add fallback' })).toBeDisabled();
    await u.click(within(region).getByRole('button', { name: 'Remove fallback 2' }));
    expect(within(region).getByRole('button', { name: 'Add fallback' })).toBeEnabled();

    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    const browser = saved(api).steps[0]?.browser as { actions: Record<string, unknown>[] };
    expect(browser.actions[1]).toEqual({
      type: 'click',
      selector: 'role=button[name="Pay now"]',
      fallbackSelectors: ['[data-test="pay"]', 'text="Pay now"', 'form button'],
    });
  });

  it('fields shown follow the action type', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    await u.click(within(region).getByRole('button', { name: /^2 · Click/ }));
    const field = (label: string) => within(region).queryByLabelText(label);
    expect(field('Selector')).toHaveValue('role=button[name="Pay now"]');
    expect(field('Wait for a response whose URL contains')).toBeInTheDocument();
    expect(field('Value')).toBeNull();

    await u.selectOptions(within(region).getByLabelText('Action'), 'fill');
    expect(field('Value')).toBeInTheDocument();
    expect(field('Wait for a response whose URL contains')).toBeNull();
    expect(field('Selector')).toHaveValue('role=button[name="Pay now"]');
    expect(field('Fallback 1')).toHaveValue('[data-test="pay"]');

    await u.selectOptions(within(region).getByLabelText('Action'), 'waitForTimeout');
    expect(field('Wait (ms)')).toBeInTheDocument();
    expect(field('Selector')).toBeNull();

    await u.selectOptions(within(region).getByLabelText('Action'), 'navigate');
    expect(field('URL')).toBeInTheDocument();
    expect(field('Wait until')).toBeInTheDocument();
  });

  it('an extract from a response needs URL contains', async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    await u.click(within(region).getByRole('tab', { name: /Extract/ }));
    await u.click(within(region).getByRole('button', { name: 'Add extract' }));
    await u.type(within(region).getByLabelText('Extract 1 variable'), 'orderId');
    expect(within(region).getByLabelText('Extract 1 source')).toHaveValue('response');
    const where = within(region).getByLabelText('Extract 1 URL contains');
    expect(where).toHaveAttribute('aria-invalid', 'true');
    expect(within(region).getByText('Enter part of the response URL.')).toBeInTheDocument();

    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent(
      'Step 1 · Buy as a guest, extract 1: Enter part of the response URL.',
    );
    expect(patches(api)).toHaveLength(0);

    await u.type(where, '/api/orders');
    await u.type(within(region).getByLabelText('Extract 1 JSONPath'), '$.id');
    expect(where).not.toHaveAttribute('aria-invalid');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    const browser = saved(api).steps[0]?.browser as { extracts: unknown[] };
    expect(browser.extracts).toEqual([
      { variable: 'orderId', source: 'response', urlContains: '/api/orders', jsonPath: '$.id' },
    ]);
  });

  it('settings default to smart pacing and blocked service workers', async () => {
    const api = server({
      'GET /api/workflows/w1': () => ({ body: { ...WORKFLOW, steps: [] } }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Add step' }));
    await u.click(await screen.findByRole('menuitem', { name: /Browser/ }));
    const region = inspector(/^Step 1 · Browser/);
    await u.click(within(region).getByRole('tab', { name: 'Settings' }));
    expect(within(region).getByLabelText('Pacing')).toHaveValue('smart');
    expect(within(region).getByLabelText('Wait until')).toHaveValue('load');
    expect(within(region).getByLabelText('Action timeout (s)')).toHaveValue('');
    expect(
      within(region).getByRole('checkbox', { name: /Allow service workers/ }),
    ).not.toBeChecked();
    expect(
      within(region).getByRole('checkbox', { name: /Take a screenshot after every action/ }),
    ).not.toBeChecked();

    await u.selectOptions(within(region).getByLabelText('Pacing'), 'natural');
    await u.type(within(region).getByLabelText('Action timeout (s)'), '45');
    await u.click(within(region).getByRole('checkbox', { name: /Allow service workers/ }));
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    const browser = saved(api).steps[0]?.browser as { settings: unknown };
    expect(browser.settings).toEqual({
      ...DEFAULT_SETTINGS,
      pacing: 'natural',
      serviceWorkers: 'allow',
      timeoutMs: 45_000,
    });
  });

  it('viewers see the actions read-only', async () => {
    server({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    expect(actionLabels(region)).toEqual([
      'Go to https://shop.example/cart',
      'Click role=button[name="Pay now"]',
      'Fill #email',
    ]);
    expect(within(main()).getByText('3 actions · ends at shop.example')).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: 'Add action' })).toBeNull();
    await u.click(within(region).getByRole('button', { name: /^2 · Click/ }));
    expect(within(region).getByLabelText('Selector')).toBeDisabled();
    expect(within(region).queryByRole('button', { name: 'Add fallback' })).toBeNull();
    expect(within(region).queryByRole('button', { name: 'Move action 2 up' })).toBeNull();
    await u.click(within(region).getByRole('tab', { name: 'Settings' }));
    expect(within(region).getByLabelText('Pacing')).toBeDisabled();
  });
});

describe('browser step editor and web apps', () => {
  const QA = {
    ...STAGING,
    id: 'e4',
    name: 'QA',
    webApps: [{ name: 'shop', url: 'https://shop.example' }],
  };

  it('a Go to URL on a web app of the current environment offers its name', async () => {
    const api = server({
      'GET /api/environments': () => ({ body: { environments: [QA] } }),
      'GET /api/preferences/environment': () => ({ body: { environmentId: 'e4' } }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    await u.click(within(region).getByRole('button', { name: /^1 · Go to/ }));
    expect(
      within(region).getByText('This is shop in QA. Use {{shop}} so it runs on every environment.'),
    ).toBeInTheDocument();
    await u.click(within(region).getByRole('button', { name: 'Use {{shop}}' }));
    expect(within(region).getByLabelText('URL')).toHaveValue('{{shop}}/cart');
    expect(within(region).queryByText(/This is shop in QA/)).toBeNull();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    const browser = saved(api).steps[0]?.browser as { actions: { url?: string }[] };
    expect(browser.actions[0]?.url).toBe('{{shop}}/cart');
  });

  it('no hint when the URL is on no web app of the current environment', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, region } = await openStep();
    await u.click(within(region).getByRole('button', { name: /^1 · Go to/ }));
    expect(within(region).getByLabelText('URL')).toHaveValue('https://shop.example/cart');
    expect(within(region).queryByRole('button', { name: /^Use \{\{/ })).toBeNull();
  });
});
