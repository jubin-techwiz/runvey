import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const PATH = '/tests/t1?kind=test-case';

const TEST_CASE = {
  id: 't1',
  name: 'Get order by id',
  description: '',
  tags: [],
  apiId: null,
  environmentId: null,
  request: {
    method: 'GET',
    url: '/orders/{orderId}',
    pathParams: { orderId: 'ord_7Q2' },
    query: {},
    headers: {},
  },
  assertions: [{ type: 'status', op: 'equals', expected: 200 }],
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

const finishedRun = {
  id: 'r9',
  kind: 'test-case',
  refId: 't1',
  refName: 'Get order by id',
  runNumber: 14,
  status: 'failed',
  trigger: { type: 'manual', refId: null, name: null },
  alerts: null,
  environment: { id: 'e1', name: 'Staging', protected: false },
  environmentSource: 'selected',
  startedAt: '2026-12-27T09:58:00.000Z',
  finishedAt: '2026-12-27T09:58:01.000Z',
  durationMs: 312,
  counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
  failure: { stepIndex: 0, stepName: 'Get order by id', message: '1 of 2 assertions failed' },
  parentRunId: null,
  startedBy: { id: 'u1', name: 'Olive Owner' },
  createdAt: '2026-12-27T09:58:00.000Z',
  steps: [
    {
      index: 0,
      stepId: null,
      name: 'Get order by id',
      type: 'request',
      status: 'failed',
      disabled: false,
      durationMs: 312,
      request: {
        method: 'GET',
        url: 'https://staging.example.com/orders/ord_7Q2',
        headers: {},
      },
      response: {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        body: '{"id":"ord_7Q2","status":"pending"}',
        bodyEncoding: 'text',
        sizeBytes: 1229,
        truncated: false,
        durationMs: 300,
      },
      assertions: [
        { name: 'status equals 200', passed: true, expected: '200', actual: '200' },
        { name: '$.status equals "paid"', passed: false, expected: 'paid', actual: 'pending' },
      ],
      extracted: {},
      warnings: [],
      error: null,
      curl: null,
      poll: null,
      children: [],
    },
  ],
  children: [],
  resume: null,
  resumedFrom: null,
};

function editorServer(extra: Record<string, FakeHandler> = {}, selected = 'e1') {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: selected } }),
    'GET /api/test-cases/t1': () => ({ body: TEST_CASE }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    'GET /api/runs/r9': () => ({ body: finishedRun }),
    'POST /api/runs': () => ({ status: 202, body: { runId: 'r9' } }),
    ...extra,
  });
}

describe('test case editor', () => {
  it('saves and runs a test case and shows expected vs actual', async () => {
    const api = editorServer({
      'PATCH /api/test-cases/t1': (call) => ({
        body: {
          ...TEST_CASE,
          ...(call.body as object),
          updatedAt: '2026-12-27T09:30:00.000Z',
        },
      }),
    });
    await renderApp(PATH);
    const u = userEvent.setup();
    expect(
      await within(main()).findByRole('heading', { level: 1, name: 'Get order by id' }),
    ).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Add assertion' }));
    await u.selectOptions(within(main()).getByLabelText('Assertion 2 check'), 'jsonpath');
    await u.type(within(main()).getByLabelText('Assertion 2 JSONPath'), '$.status');
    await u.selectOptions(within(main()).getByLabelText('Assertion 2 operator'), 'equals');
    await u.type(within(main()).getByLabelText('Assertion 2 expected'), 'paid');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        request: { method: 'GET', url: '/orders/{orderId}', pathParams: { orderId: 'ord_7Q2' } },
        assertions: [
          { type: 'status', op: 'equals', expected: 200 },
          { type: 'jsonpath', jsonPath: '$.status', op: 'equals', expected: 'paid' },
        ],
        expectedUpdatedAt: TEST_CASE.updatedAt,
      }),
    );
    await u.click(within(main()).getByRole('button', { name: /^Run/ }));
    const result = await within(main()).findByRole('region', { name: 'Last run' });
    // the run's status, and the one assertion that failed
    expect(await within(result).findAllByText('Failed')).toHaveLength(2);
    expect(within(result).getByText(/Staging · 312 ms · .* · 1 of 2 passed/)).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'Open run #14' })).toHaveAttribute(
      'href',
      '/runs/r9',
    );
    const failed = within(result).getByText('$.status equals "paid"').closest('li');
    if (!failed) throw new Error('no assertion row');
    expect(within(failed).getByText('paid')).toBeInTheDocument();
    expect(within(failed).getByText('pending')).toBeInTheDocument();
    expect(within(result).getByText('200 OK')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/api/runs' && c.method === 'POST')?.body).toEqual({
      target: { kind: 'test-case', id: 't1' },
    });
  });

  it('the run shortcut sends once', async () => {
    let release: () => void = () => {};
    const api = editorServer({
      'POST /api/runs': () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 202, body: { runId: 'r9' } });
        }),
    });
    await renderApp(PATH);
    const u = userEvent.setup();
    await u.click(await within(main()).findByLabelText('URL'));
    await u.keyboard('{Control>}{Enter}{/Control}');
    await within(main()).findByRole('button', { name: /Running/ });
    await u.keyboard('{Control>}{Enter}{/Control}');
    release();
    await within(main()).findByRole('link', { name: 'Open run #14' });
    expect(api.calls.filter((c) => c.path === '/api/runs' && c.method === 'POST')).toHaveLength(1);
  });

  it('a stale save says so and keeps edits', async () => {
    const message =
      'Someone saved this test after you opened it. Reload it to see their changes, then make yours again.';
    editorServer({
      'PATCH /api/test-cases/t1': () => ({
        status: 412,
        body: { error: { code: 'PRECONDITION_FAILED', message } },
      }),
    });
    await renderApp(PATH);
    const u = userEvent.setup();
    const url = await within(main()).findByLabelText('URL');
    await u.clear(url);
    await u.type(url, '/orders');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent(message);
    expect(url).toHaveValue('/orders');
  });

  it('running on production names the environment, method and URL', async () => {
    let sent = 0;
    const api = editorServer(
      {
        'POST /api/runs': () => {
          sent++;
          return { status: 202, body: { runId: 'r9' } };
        },
      },
      'e2',
    );
    await renderApp(PATH);
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: /^Run/ }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Send GET https://api.example.com/orders/ord_7Q2 to Live?',
    });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(sent).toBe(0);
    await u.click(within(dialog).getByRole('button', { name: 'Run on Live' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/runs' && c.method === 'POST')?.body).toEqual({
        target: { kind: 'test-case', id: 't1' },
        confirmProduction: true,
      }),
    );
  });

  it('viewers see the test without Save or Run', async () => {
    editorServer({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp(PATH);
    expect(await within(main()).findByLabelText('URL')).toBeDisabled();
    expect(within(main()).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(main()).queryByRole('button', { name: /^Run/ })).toBeNull();
  });

  it('lists the runs of this test', async () => {
    editorServer({
      'GET /api/runs': (call) => ({
        body: call.path.includes('refId=t1')
          ? { runs: [finishedRun], total: 1 }
          : { runs: [], total: 0 },
      }),
    });
    await renderApp(PATH);
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('tab', { name: /Runs/ }));
    const table = await within(main()).findByRole('table', { name: 'Runs of this test' });
    expect(within(table).getByRole('link', { name: '#14' })).toHaveAttribute('href', '/runs/r9');
    expect(within(table).getByText('Failed')).toBeInTheDocument();
    expect(within(table).getByText('Staging')).toBeInTheDocument();
  });
});
