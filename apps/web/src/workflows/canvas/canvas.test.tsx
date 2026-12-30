import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

// The canvas: the same workflow as the List view, as boxes in a chain.

const main = () => screen.getByRole('main');
const stamps = { createdAt: '2026-12-27T09:00:00.000Z', updatedAt: '2026-12-27T09:00:00.000Z' };
const apiStep = (id: string, name: string, method: string, url: string) => ({
  id,
  name,
  type: 'api',
  enabled: true,
  continueOnFailure: false,
  apiId: null,
  request: { method, url, pathParams: {}, query: {}, headers: {} },
  assertions: [],
  extracts: [],
  poll: null,
});
const WORKFLOW = {
  id: 'w1',
  name: 'Pet checkout',
  description: '',
  tags: [],
  version: 1,
  lastChange: null,
  environmentId: null,
  variables: [],
  steps: [
    apiStep('s1', 'Sign in', 'POST', '/auth/login'),
    apiStep('s2', 'Get pet', 'GET', '/pet/1'),
    apiStep('s3', 'Check order', 'GET', '/store/order/1'),
  ],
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
const saved = (api: ReturnType<typeof server>) =>
  api.calls.findLast((c) => c.method === 'PATCH')?.body as { steps: Record<string, unknown>[] };
const canvas = () => within(main()).findByRole('region', { name: 'Workflow canvas' });
const boxNames = () =>
  within(screen.getByRole('region', { name: 'Workflow canvas' }))
    .getAllByRole('group', { name: /^Step \d+:/ })
    .map((g) => g.getAttribute('aria-label'));

describe('workflow canvas', () => {
  it('each step is a box named for screen readers', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    await canvas();
    expect(boxNames()).toEqual([
      'Step 1: Sign in (API request)',
      'Step 2: Get pet (API request)',
      'Step 3: Check order (API request)',
    ]);
    expect(within(main()).getByRole('button', { name: 'Canvas' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(main()).getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
  });

  it("Move down in a box's menu reorders the steps and marks the workflow unsaved", async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    const u = userEvent.setup();
    await canvas();
    expect(within(main()).getByRole('button', { name: 'Save' })).toBeDisabled();
    await u.click(within(main()).getByRole('button', { name: 'Actions for step 1, Sign in' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Move down' }));
    expect(boxNames()).toEqual([
      'Step 1: Get pet (API request)',
      'Step 2: Sign in (API request)',
      'Step 3: Check order (API request)',
    ]);
    const save = within(main()).getByRole('button', { name: 'Save' });
    expect(save).toBeEnabled();
    await u.click(save);
    await waitFor(() => expect(saved(api)).toBeDefined());
    expect(saved(api).steps.map((s) => s.id)).toEqual(['s2', 's1', 's3']);
  });

  it('clicking a box opens the inspector beside the canvas', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    const u = userEvent.setup();
    await canvas();
    const box = within(main()).getByRole('group', { name: 'Step 2: Get pet (API request)' });
    await u.click(within(box).getByRole('button', { pressed: false }));
    expect(within(main()).getByRole('region', { name: 'Step 2 · Get pet' })).toBeInTheDocument();
  });

  it('a viewer sees the canvas without edit controls', async () => {
    server({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    await canvas();
    expect(boxNames()).toHaveLength(3);
    expect(within(main()).queryByRole('button', { name: /^Actions for step/ })).toBeNull();
    expect(within(main()).queryByRole('switch')).toBeNull();
    expect(within(main()).queryByRole('button', { name: 'Add step' })).toBeNull();
  });

  it('Turn off fades a box and saves enabled: false', async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    const u = userEvent.setup();
    await canvas();
    await u.click(within(main()).getByRole('switch', { name: 'Step 2 on' }));
    const box = within(main()).getByRole('group', { name: 'Step 2: Get pet (API request)' });
    expect(box).toHaveAttribute('data-off', 'true');
    expect(within(main()).getByRole('switch', { name: 'Step 2 on' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    expect(saved(api).steps[1]).toMatchObject({ id: 's2', enabled: false });
  });

  it('the List button goes back to the list', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow&view=canvas');
    const u = userEvent.setup();
    await canvas();
    await u.click(within(main()).getByRole('button', { name: 'List' }));
    expect(await within(main()).findByRole('list', { name: 'Steps' })).toBeInTheDocument();
    expect(within(main()).queryByRole('region', { name: 'Workflow canvas' })).toBeNull();
  });
});
