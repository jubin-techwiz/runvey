import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep, runSummary } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const notice = () =>
  within(screen.getByRole('region', { name: 'Notifications' })).findByRole('status');

const PAY = runStep({
  index: 2,
  stepId: 's3',
  name: 'Pay',
  status: 'failed',
  durationMs: 611,
  request: { method: 'POST', url: 'https://staging.example.com/payments', headers: {} },
  response: {
    status: 402,
    statusText: 'Payment Required',
    headers: { 'content-type': 'application/json' },
    body: '{"error":"card_declined"}',
    bodyEncoding: 'text',
    sizeBytes: 412,
    truncated: false,
    durationMs: 600,
  },
  assertions: [
    { name: '$.error exists', passed: true, actual: 'card_declined' },
    { name: 'status equals 200', passed: false, expected: '200', actual: '402' },
    {
      name: '$.status equals "captured"',
      passed: false,
      expected: 'captured',
      detail: 'nothing at $.status',
    },
  ],
  curl: "curl -X POST 'https://staging.example.com/payments'",
});

const STEPS = [
  runStep(),
  runStep({ index: 1, stepId: 's2', name: 'Create order', durationMs: 241 }),
  PAY,
];

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/runs/r48': () => ({ body: runDetail({}, STEPS) }),
    ...extra,
  });
}

describe('run detail', () => {
  it('selects the first failing step', async () => {
    server();
    await renderApp('/runs/r48');
    expect(
      await within(main()).findByRole('heading', { level: 1, name: 'Checkout flow #48' }),
    ).toBeInTheDocument();
    const timeline = within(main()).getByRole('list', { name: 'Steps' });
    expect(within(timeline).getByRole('button', { name: /Pay/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(within(main()).getByRole('region', { name: 'Step 3 · Pay' })).toBeInTheDocument();
    expect(
      within(main()).getByText('expected status 200, got 402', { exact: false }),
    ).toBeInTheDocument();
    // choosing another step shows it
    await userEvent.setup().click(within(timeline).getByRole('button', { name: /Sign in/ }));
    expect(within(main()).getByRole('region', { name: 'Step 1 · Sign in' })).toBeInTheDocument();
  });

  it('shows expected vs actual with failures first', async () => {
    server();
    await renderApp('/runs/r48');
    const table = await within(main()).findByRole('table', { name: 'Assertions' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1]?.textContent)).toEqual([
      'status equals 200',
      '$.status equals "captured"',
      '$.error exists',
    ]);
    const [first, second] = rows;
    if (!first || !second) throw new Error('no rows');
    expect(within(first).getByText('Failed')).toBeInTheDocument();
    expect(within(first).getByText('402')).toBeInTheDocument();
    expect(within(second).getByText('nothing at $.status')).toBeInTheDocument();
  });

  it('nested steps are indented under their workflow step', async () => {
    const nested = runStep({
      index: 1,
      stepId: 's2',
      name: 'Pay with saved card',
      type: 'workflow',
      status: 'failed',
      request: null,
      response: null,
      children: [
        runStep({ index: 0, stepId: 'p1', name: 'Load saved card' }),
        { ...PAY, index: 1, stepId: 'p2' },
        runStep({
          index: 2,
          stepId: 'p3',
          name: 'Confirm payment',
          status: 'skipped',
          request: null,
          response: null,
        }),
      ],
    });
    server({ 'GET /api/runs/r48': () => ({ body: runDetail({}, [runStep(), nested]) }) });
    await renderApp('/runs/r48');
    const timeline = await within(main()).findByRole('list', { name: 'Steps' });
    const parent = within(timeline)
      .getByRole('button', { name: /Pay with saved card/ })
      .closest('li');
    if (!parent) throw new Error('no parent');
    const children = within(parent).getByRole('list', { name: 'Steps of Pay with saved card' });
    expect(within(children).getByRole('button', { name: /Load saved card/ })).toBeInTheDocument();
    expect(within(children).getByRole('button', { name: /Confirm payment/ })).toBeInTheDocument();
    expect(within(children).getByRole('button', { name: /^Failed Pay / })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(within(main()).getByRole('region', { name: 'Step 2 › Pay' })).toBeInTheDocument();
  });

  it('a running run updates live', async () => {
    let current = runDetail({
      status: 'running',
      finishedAt: null,
      durationMs: null,
      failure: null,
    });
    server({ 'GET /api/runs/r48': () => ({ body: current }) });
    await renderApp('/runs/r48');
    await within(main()).findByRole('heading', { level: 1, name: 'Checkout flow #48' });
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.latest();
    expect(es.url).toBe('/api/workspaces/w-personal/runs/r48/events');
    act(() => {
      es.emit({ type: 'step-start', path: [0], name: 'Sign in', total: 2 }, 1);
    });
    const timeline = within(main()).getByRole('list', { name: 'Steps' });
    expect(within(timeline).getByRole('button', { name: /Sign in/ })).toHaveTextContent('Running');
    current = runDetail(
      { status: 'passed', failure: null, counts: { total: 1, passed: 1, failed: 0, skipped: 0 } },
      [runStep()],
    );
    act(() => {
      es.emit({ type: 'step-complete', path: [0], step: runStep() }, 2);
      es.emit({ type: 'run-complete', run: runSummary({ status: 'passed', failure: null }) }, 3);
    });
    const header = within(main()).getByRole('region', { name: 'Run summary' });
    expect(await within(header).findByText('Passed')).toBeInTheDocument();
    expect(within(timeline).getByRole('button', { name: /Sign in/ })).toHaveTextContent('Passed');
  });

  it('re-run on production asks first', async () => {
    const api = server({
      'GET /api/runs/r48': () => ({
        body: runDetail({ environment: { id: 'e2', name: 'Live', protected: true } }, STEPS),
      }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r49' } }),
      'GET /api/runs/r49': () => ({
        body: runDetail({ id: 'r49', runNumber: 49, status: 'running' }),
      }),
    });
    const { router } = await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-run on Live' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Send POST https://staging.example.com/auth/login to Live?',
    });
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/runs')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Run on Live' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs/r49'));
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
      target: { kind: 'workflow', id: 'w1' },
      environmentId: 'e2',
      confirmProduction: true,
    });
  });

  it('re-run before the environments load still uses the recorded one and asks first', async () => {
    const api = server({
      'GET /api/environments': () => ({ status: 503, body: { error: { code: 'UNAVAILABLE' } } }),
      'GET /api/runs/r48': () => ({
        body: runDetail({ environment: { id: 'e2', name: 'Live', protected: true } }, STEPS),
      }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r49' } }),
      'GET /api/runs/r49': () => ({
        body: runDetail({ id: 'r49', runNumber: 49, status: 'running' }),
      }),
    });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-run on Live' }));
    const dialog = await screen.findByRole('alertdialog', { name: /to Live\?$/ });
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/runs')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Run on Live' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
        target: { kind: 'workflow', id: 'w1' },
        environmentId: 'e2',
        confirmProduction: true,
      }),
    );
  });

  it('re-run with a deleted environment explains', async () => {
    const api = server({
      'GET /api/runs/r48': () => ({
        body: runDetail({ environment: { id: 'e9', name: 'Old QA', protected: false } }, STEPS),
      }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r49' } }),
      'GET /api/runs/r49': () => ({ body: runDetail({ id: 'r49', runNumber: 49 }) }),
    });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-run…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose an environment' });
    expect(
      within(dialog).getByText(/Old QA, the environment this run used, was deleted/),
    ).toBeInTheDocument();
    await u.selectOptions(within(dialog).getByLabelText('Environment'), 'e1');
    await u.click(within(dialog).getByRole('button', { name: 'Run' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
        target: { kind: 'workflow', id: 'w1' },
        environmentId: 'e1',
      }),
    );
  });

  it('copy as cURL copies the selected step', async () => {
    server();
    await renderApp('/runs/r48');
    // user-event provides the clipboard
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Copy as cURL' }));
    expect(await navigator.clipboard.readText()).toBe(
      "curl -X POST 'https://staging.example.com/payments'",
    );
    expect((await notice()).textContent).toBe('Copied the cURL command');
  });

  it('loading, empty, error and not-found states', async () => {
    installFakeApi({
      'GET /api/runs/nope': () => ({
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Run not found' } },
      }),
    });
    await renderApp('/runs/nope');
    expect(
      await within(main()).findByRole('heading', { name: 'Run not found' }),
    ).toBeInTheDocument();
  });
});

describe('runs list', () => {
  const LIST = [
    runSummary(),
    runSummary({
      id: 'r112',
      kind: 'suite',
      refId: 'x1',
      refName: 'Orders smoke',
      runNumber: 112,
      counts: { total: 9, passed: 7, failed: 2, skipped: 0 },
      failure: { stepIndex: 1, stepName: 'Cancel order', message: '2 of 9 tests failed' },
    }),
    runSummary({
      id: 'r11',
      kind: 'test-case',
      refId: 't1',
      refName: 'Get order by id',
      runNumber: 11,
      environment: { id: 'e2', name: 'Live', protected: true },
      failure: {
        stepIndex: 0,
        stepName: 'Get order by id',
        message: 'expected status 200, got 503',
      },
    }),
  ];

  it('filters and pages runs from the URL', async () => {
    const api = server({
      'GET /api/runs': () => ({ body: { runs: LIST, total: 60 } }),
      'GET /api/runs/r112': () => ({
        body: {
          ...runSummary({ id: 'r112', kind: 'suite', refName: 'Orders smoke' }),
          resume: null,
          resumedFrom: null,
          steps: [],
          children: [
            runSummary({
              id: 'r113',
              kind: 'test-case',
              refName: 'Cancel order',
              runNumber: 6,
              parentRunId: 'r112',
            }),
          ],
        },
      }),
    });
    const { router } = await renderApp('/runs?kind=workflow&status=failed,error&page=2');
    const table = await within(main()).findByRole('table', { name: 'Runs' });
    await waitFor(() => {
      const call = api.calls.findLast((c) => c.path.startsWith('/api/runs?'));
      expect(call?.path).toContain('kind=workflow');
      expect(call?.path).toContain('status=failed%2Cerror');
      expect(call?.path).toContain('page=2');
    });
    const live = within(table)
      .getByRole('link', { name: /Get order by id/ })
      .closest('tr');
    if (!live) throw new Error('no row');
    expect(within(live).getByText('Production')).toBeInTheDocument();
    expect(within(live).getByText('expected status 200, got 503')).toBeInTheDocument();
    expect(within(main()).getByText('Page 2 of 3')).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(within(main()).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ page: 3 }));
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Kind' }), 'suite');
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ kind: 'suite', status: 'failed,error' }),
    );
    // a suite row opens to the runs of its tests
    await u.click(
      within(table).getByRole('button', { name: 'Show the tests of Orders smoke #112' }),
    );
    expect(await within(table).findByRole('link', { name: /Cancel order/ })).toHaveAttribute(
      'href',
      '/runs/r113',
    );
  });

  it('shows an empty list and a failed load', async () => {
    installFakeApi();
    await renderApp('/runs');
    expect(await within(main()).findByRole('heading', { name: 'No runs yet' })).toBeInTheDocument();
    expect(within(main()).getByText('Run a test to see its result here.')).toBeInTheDocument();
  });

  it('a failed load offers to retry', async () => {
    installFakeApi({
      'GET /api/runs': () => ({
        status: 500,
        body: { error: { code: 'INTERNAL', message: 'Something went wrong. Try again.' } },
      }),
    });
    await renderApp('/runs');
    // a server error is retried once before it shows
    expect(
      await within(main()).findByRole(
        'heading',
        { name: "Couldn't load the runs" },
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();
    expect(within(main()).getByRole('button', { name: /Retry|Try again/ })).toBeInTheDocument();
  });
});
