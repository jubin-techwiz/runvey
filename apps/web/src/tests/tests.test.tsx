import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { ORDER_ENDPOINTS, ORDERS_SOURCE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const notice = () =>
  within(screen.getByRole('region', { name: 'Notifications' })).findByRole('status');

const summary = (over: Record<string, unknown>) => ({
  id: 't1',
  kind: 'test-case',
  name: 'List orders',
  tags: [],
  detail: 'GET /orders',
  apiId: 'a1',
  lastRun: null,
  updatedAt: '2026-12-27T10:00:00.000Z',
  ...over,
});

const TESTS = [
  summary({
    id: 't1',
    tags: ['smoke'],
    lastRun: { id: 'r1', status: 'passed', finishedAt: '2026-12-27T10:00:00.000Z' },
  }),
  summary({
    id: 'w1',
    kind: 'workflow',
    name: 'Checkout',
    detail: '4 steps',
    apiId: null,
    lastRun: { id: 'r2', status: 'failed', finishedAt: '2026-12-27T10:00:00.000Z' },
  }),
  summary({ id: 's1', kind: 'suite', name: 'Nightly', detail: '3 tests', apiId: null }),
];

function testsServer(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/tests': () => ({ body: { tests: TESTS, total: TESTS.length } }),
    'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
    'GET /api/apis': () => ({ body: { apis: ORDER_ENDPOINTS, total: ORDER_ENDPOINTS.length } }),
    ...extra,
  });
}

const row = async (name: string) => {
  const table = await within(main()).findByRole('table', { name: 'Tests' });
  const link = await within(table).findByRole('link', { name });
  const tr = link.closest('tr');
  if (!tr) throw new Error(`no row for ${name}`);
  return tr;
};

describe('Tests list', () => {
  it('lists tests of every kind with their last run', async () => {
    testsServer();
    await renderApp('/tests');
    const caseRow = await row('List orders');
    expect(within(caseRow).getByText('Test case')).toBeInTheDocument();
    expect(within(caseRow).getByText('/orders')).toBeInTheDocument();
    expect(within(caseRow).getByText('smoke')).toBeInTheDocument();
    expect(within(caseRow).getByText('Passed')).toBeInTheDocument();
    const flowRow = await row('Checkout');
    expect(within(flowRow).getByText('Workflow')).toBeInTheDocument();
    expect(within(flowRow).getByText('4 steps')).toBeInTheDocument();
    expect(within(flowRow).getByText('Failed')).toBeInTheDocument();
    const suiteRow = await row('Nightly');
    expect(within(suiteRow).getByText('Suite')).toBeInTheDocument();
    expect(within(suiteRow).getByText('Never run')).toBeInTheDocument();
    expect(within(suiteRow).getByRole('link', { name: 'Nightly' })).toHaveAttribute(
      'href',
      '/tests/s1?kind=suite',
    );
  });

  it('filters by kind and text and keeps them in the URL', async () => {
    const api = testsServer();
    const { router } = await renderApp('/tests?kind=suite');
    const kind = await within(main()).findByRole('combobox', { name: 'Kind' });
    expect(kind).toHaveValue('suite');
    await waitFor(() =>
      expect(
        api.calls.some((c) => c.path.startsWith('/api/tests?') && c.path.includes('kind=suite')),
      ).toBe(true),
    );
    const u = userEvent.setup();
    await u.selectOptions(kind, 'workflow');
    await u.type(within(main()).getByRole('searchbox', { name: 'Search tests' }), 'check');
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ kind: 'workflow', q: 'check' }),
    );
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) =>
            c.path.startsWith('/api/tests?') &&
            c.path.includes('kind=workflow') &&
            c.path.includes('q=check'),
        ),
      ).toBe(true),
    );
  });

  it('creates tests from endpoints and opens the first', async () => {
    const api = testsServer({
      'POST /api/tests/from-apis': (call) => ({
        status: 201,
        body: {
          tests: (call.body as { apiIds: string[] }).apiIds.map((id, i) =>
            summary({ id: `new${i}`, apiId: id }),
          ),
        },
      }),
      'GET /api/test-cases/new0': () => ({
        body: {
          id: 'new0',
          name: 'List orders',
          description: '',
          tags: [],
          apiId: 'a1',
          environmentId: null,
          request: { method: 'GET', url: '/orders', pathParams: {}, query: {}, headers: {} },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T10:00:00.000Z',
        },
      }),
    });
    const { router } = await renderApp('/tests');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'New test' }));
    await u.click(await screen.findByRole('menuitem', { name: /From an API/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Create tests from an API' });
    expect(within(dialog).getByRole('button', { name: 'Create tests' })).toBeDisabled();
    await u.click(await within(dialog).findByRole('checkbox', { name: 'GET /orders' }));
    await u.click(within(dialog).getByRole('checkbox', { name: 'POST /orders' }));
    await u.type(within(dialog).getByRole('searchbox', { name: 'Filter endpoints' }), 'customer');
    expect(within(dialog).queryByRole('checkbox', { name: 'GET /orders' })).toBeNull();
    expect(within(dialog).getByText('2 selected · up to 100')).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Create 2 tests' }));
    expect((await notice()).textContent).toBe('Created 2 tests');
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ apiIds: ['a1', 'a2'] });
    await waitFor(() => expect(router.state.location.pathname).toBe('/tests/new0'));
    expect(router.state.location.search).toEqual({ kind: 'test-case' });
  });

  it('AI is coming soon, and Record in browser opens the recorder', async () => {
    testsServer();
    const { router } = await renderApp('/tests');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'New test' }));
    const ai = await screen.findByRole('menuitem', { name: /Describe to AI/ });
    expect(ai).toHaveAttribute('aria-disabled', 'true');
    expect(within(ai).getByText('Coming soon')).toBeInTheDocument();
    for (const name of [/^Record in browser/, /^Test case/, /^Workflow/, /^Suite/])
      expect(screen.getByRole('menuitem', { name })).not.toHaveAttribute('aria-disabled');
    await u.click(screen.getByRole('menuitem', { name: /^Record in browser/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tests/record'));
  });

  it('viewers do not see New test or Run', async () => {
    testsServer({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/tests');
    await row('Checkout');
    expect(within(main()).queryByRole('button', { name: 'New test' })).toBeNull();
    expect(within(main()).queryByRole('checkbox')).toBeNull();
    expect(within(main()).queryByRole('button', { name: 'Run' })).toBeNull();
    expect(within(main()).queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('bulk delete confirms and names who uses them', async () => {
    const api = testsServer({
      'POST /api/tests/bulk-delete': (call) => {
        const { dryRun } = call.body as { dryRun?: boolean };
        return {
          body: dryRun
            ? { deleted: 0, usedBy: [{ id: 's9', name: 'Release gate', kind: 'suite' }] }
            : { deleted: 2, usedBy: [] },
        };
      },
    });
    await renderApp('/tests');
    const u = userEvent.setup();
    await row('Checkout');
    expect(within(main()).queryByRole('button', { name: 'Delete' })).toBeNull();
    await u.click(within(main()).getByRole('checkbox', { name: 'Select List orders' }));
    await u.click(within(main()).getByRole('checkbox', { name: 'Select Checkout' }));
    expect(within(main()).getByText('2 selected')).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Delete 2 tests?' });
    expect(within(confirm).getByText('Release gate')).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    await u.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect((await notice()).textContent).toBe('Deleted 2 tests');
    expect(api.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { ids: ['t1', 'w1'], dryRun: true },
      { ids: ['t1', 'w1'] },
    ]);
  });

  it('teaches creating a test from an API when there are none', async () => {
    testsServer({ 'GET /api/tests': () => ({ body: { tests: [], total: 0 } }) });
    await renderApp('/tests');
    expect(
      await within(main()).findByRole('heading', { name: 'No tests yet' }),
    ).toBeInTheDocument();
    expect(within(main()).getByText('Create one from an API you imported.')).toBeInTheDocument();
    await userEvent
      .setup()
      .click(within(main()).getByRole('button', { name: 'Create a test from an API' }));
    expect(
      await screen.findByRole('dialog', { name: 'Create tests from an API' }),
    ).toBeInTheDocument();
  });
});
