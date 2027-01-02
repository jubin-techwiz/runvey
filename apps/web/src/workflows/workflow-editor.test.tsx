import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const stamps = { createdAt: '2026-12-27T09:00:00.000Z', updatedAt: '2026-12-27T09:00:00.000Z' };
const request = (method: string, url: string) => ({
  method,
  url,
  pathParams: {},
  query: {},
  headers: {},
});
const apiStep = (id: string, name: string, method: string, url: string) => ({
  id,
  name,
  type: 'api',
  enabled: true,
  continueOnFailure: false,
  apiId: null,
  request: request(method, url),
  assertions: [],
  extracts: [],
  poll: null,
});

const WORKFLOW = {
  id: 'w1',
  name: 'Checkout',
  description: '',
  tags: [],
  version: 1,
  lastChange: null,
  environmentId: null,
  variables: [],
  steps: [
    apiStep('s1', 'Sign in', 'POST', '/auth/login'),
    {
      id: 's2',
      name: 'Read claims',
      type: 'transform',
      enabled: true,
      continueOnFailure: false,
      transform: { op: 'jwt-decode', input: '{{token}}' },
      extracts: [],
    },
    apiStep('s3', 'Create order', 'POST', '/orders'),
  ],
  ...stamps,
};

const testSummary = (id: string, kind: string, name: string) => ({
  id,
  kind,
  name,
  tags: [],
  detail: kind === 'workflow' ? '3 steps' : 'GET /orders',
  apiId: null,
  lastRun: null,
  updatedAt: stamps.updatedAt,
});

const runSummary = (status: string, over: object = {}) => ({
  id: 'r1',
  kind: 'workflow',
  refId: 'w1',
  refName: 'Checkout',
  runNumber: 48,
  status,
  trigger: { type: 'manual', refId: null, name: null },
  alerts: null,
  environment: { id: 'e1', name: 'Staging', protected: false },
  environmentSource: 'selected',
  startedAt: '2026-12-27T10:00:00.000Z',
  finishedAt: null,
  durationMs: null,
  counts: { total: 3, passed: 0, failed: 0, skipped: 0 },
  failure: null,
  parentRunId: null,
  startedBy: null,
  createdAt: '2026-12-27T10:00:00.000Z',
  ...over,
});

const passed = (index: number, name: string) => ({
  index,
  stepId: `s${index + 1}`,
  name,
  type: 'api',
  status: 'passed',
  disabled: false,
  durationMs: 182,
  request: null,
  response: null,
  assertions: [],
  extracted: {},
  warnings: [],
  error: null,
  curl: null,
  poll: null,
  children: [],
});

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
    'PATCH /api/workflows/w1': (call) => ({
      body: { ...WORKFLOW, ...(call.body as object), updatedAt: '2026-12-27T09:30:00.000Z' },
    }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    'POST /api/runs': () => ({ status: 202, body: { runId: 'r1' } }),
    'GET /api/runs/r1': () => ({
      body: { ...runSummary('running'), steps: [], children: [], resume: null, resumedFrom: null },
    }),
    'GET /api/tests': () => ({
      body: {
        tests: [testSummary('w1', 'workflow', 'Checkout'), testSummary('w2', 'workflow', 'Pay')],
        total: 2,
      },
    }),
    ...extra,
  });
}

const stepsList = () => within(main()).getByRole('list', { name: 'Steps' });
const stepNames = () =>
  within(stepsList())
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('data-step-name'));
const saved = (api: ReturnType<typeof server>) =>
  api.calls.findLast((c) => c.method === 'PATCH')?.body as { steps: Record<string, unknown>[] };

describe('workflow editor', () => {
  it('adds, reorders by keyboard and disables steps', async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await within(main()).findByRole('list', { name: 'Steps' });
    expect(stepNames()).toEqual(['Sign in', 'Read claims', 'Create order']);
    expect(within(main()).getByRole('button', { name: 'Canvas' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await u.click(within(main()).getByRole('button', { name: 'Add step' }));
    expect(await screen.findByRole('menuitem', { name: /Browser/ })).not.toHaveAttribute(
      'aria-disabled',
    );
    await u.click(screen.getByRole('menuitem', { name: /Transform/ }));
    expect(stepNames()).toEqual(['Sign in', 'Read claims', 'Create order', 'Transform']);
    await u.click(within(main()).getByRole('button', { name: 'Move Create order up' }));
    expect(stepNames()).toEqual(['Sign in', 'Create order', 'Read claims', 'Transform']);
    expect(within(main()).getByRole('button', { name: 'Move Sign in up' })).toBeDisabled();
    await u.click(within(main()).getByRole('switch', { name: 'Read claims enabled' }));
    const off = within(stepsList()).getAllByRole('listitem')[2];
    if (!off) throw new Error('no row');
    expect(within(off).getByText('Off')).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    const steps = saved(api).steps;
    expect(steps.map((s) => s.name)).toEqual([
      'Sign in',
      'Create order',
      'Read claims',
      'Transform',
    ]);
    expect(steps[2]).toMatchObject({ id: 's2', enabled: false });
    expect(steps[3]).toMatchObject({ type: 'transform', enabled: true });
    expect(new Set(steps.map((s) => s.id)).size).toBe(4);
  });

  it("inspector edits an API step's extracts and poll", async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Create order' }));
    const inspector = within(main()).getByRole('region', { name: 'Step 3 · Create order' });
    await u.click(within(inspector).getByRole('tab', { name: /Extracts/ }));
    await u.click(within(inspector).getByRole('button', { name: 'Add extract' }));
    await u.type(within(inspector).getByLabelText('Extract 1 variable'), 'orderId');
    await u.type(within(inspector).getByLabelText('Extract 1 JSONPath'), '$.id');
    await u.click(within(inspector).getByRole('tab', { name: /Poll/ }));
    await u.click(within(inspector).getByRole('checkbox', { name: 'Poll until it passes' }));
    const interval = within(inspector).getByLabelText('Every (seconds)');
    await u.clear(interval);
    await u.type(interval, '2');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved(api)).toBeDefined());
    expect(saved(api).steps[2]).toMatchObject({
      extracts: [{ variable: 'orderId', jsonPath: '$.id' }],
      poll: {
        until: [{ type: 'status', op: 'equals', expected: 200 }],
        intervalMs: 2000,
        timeoutMs: 300_000,
        backoff: 'none',
      },
    });
  });

  it('a workflow cannot nest itself in the picker', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Add step' }));
    await u.click(await screen.findByRole('menuitem', { name: /Run a workflow/ }));
    const inspector = within(main()).getByRole('region', { name: /^Step 4/ });
    const picker = await within(inspector).findByRole('combobox', { name: 'Workflow' });
    await waitFor(() =>
      expect(within(picker).getByRole('option', { name: 'Pay' })).toBeInTheDocument(),
    );
    expect(within(picker).queryByRole('option', { name: 'Checkout' })).toBeNull();
  });

  it('a nested workflow past the first 100 keeps its name, and search finds more', async () => {
    server({
      'GET /api/workflows/w1': () => ({
        body: {
          ...WORKFLOW,
          steps: [
            {
              id: 's9',
              name: 'Pay the old way',
              type: 'workflow',
              enabled: true,
              continueOnFailure: false,
              workflowId: 'w150',
            },
          ],
        },
      }),
      'GET /api/workflows/w150': () => ({ body: { ...WORKFLOW, id: 'w150', name: 'Old pay' } }),
      'GET /api/tests': (call) => ({
        body: call.path.includes('q=Refund')
          ? { tests: [testSummary('w151', 'workflow', 'Refund order')], total: 1 }
          : { tests: [testSummary('w1', 'workflow', 'Checkout')], total: 150 },
      }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await within(main()).findByRole('list', { name: 'Steps' });
    await u.click(
      within(stepsList()).getAllByRole('button', { name: /Pay the old way/ })[0] as HTMLElement,
    );
    const inspector = within(main()).getByRole('region', { name: /^Step 1/ });
    const picker = within(inspector).getByRole('combobox', { name: 'Workflow' });
    expect(await within(picker).findByRole('option', { name: 'Old pay' })).toBeInTheDocument();
    expect(picker).toHaveValue('w150');
    await u.type(within(inspector).getByRole('searchbox', { name: 'Find a workflow' }), 'Refund');
    expect(await within(picker).findByRole('option', { name: 'Refund order' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Old pay' })).toBeInTheDocument();
  });

  it('run bar shows live progress and ends with a link', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: /^Run/ }));
    const bar = await within(main()).findByRole('region', { name: 'Run' });
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.latest();
    act(() => {
      es.emit({ type: 'run-start', run: runSummary('running') }, 1);
      es.emit({ type: 'step-start', path: [0], name: 'Sign in', total: 3 }, 2);
      es.emit({ type: 'step-complete', path: [0], step: passed(0, 'Sign in') }, 3);
      es.emit({ type: 'step-start', path: [1], name: 'Read claims', total: 3 }, 4);
      es.emit(
        {
          type: 'step-progress',
          path: [1],
          attempt: 3,
          elapsedMs: 9000,
          lastStatus: 202,
          nextInMs: 5000,
        },
        5,
      );
    });
    expect(within(bar).getByText(/Step 2 of 3 on Staging/)).toBeInTheDocument();
    expect(within(bar).getByText('1 passed')).toBeInTheDocument();
    const signIn = within(stepsList()).getAllByRole('listitem')[0];
    const claims = within(stepsList()).getAllByRole('listitem')[1];
    if (!signIn || !claims) throw new Error('no rows');
    expect(within(signIn).getByText('Passed')).toBeInTheDocument();
    expect(within(claims).getByText('Running')).toBeInTheDocument();
    expect(within(claims).getByText('Attempt 3 · next in 5 s')).toBeInTheDocument();
    act(() => {
      es.emit({ type: 'run-complete', run: runSummary('passed', { durationMs: 7000 }) }, 6);
    });
    expect(await within(bar).findByRole('link', { name: 'Open run #48' })).toHaveAttribute(
      'href',
      '/runs/r1',
    );
    expect(within(bar).queryByRole('button', { name: 'Cancel run' })).toBeNull();
  });

  it('cancel stops the run', async () => {
    const api = server({ 'POST /api/runs/r1/cancel': () => ({ body: { ok: true } }) });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: /^Run/ }));
    const bar = await within(main()).findByRole('region', { name: 'Run' });
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    act(() => FakeEventSource.latest().emit({ type: 'run-start', run: runSummary('running') }, 1));
    await u.click(within(bar).getByRole('button', { name: 'Cancel run' }));
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/runs/r1/cancel')).toBe(
      true,
    );
    act(() =>
      FakeEventSource.latest().emit({ type: 'run-complete', run: runSummary('cancelled') }, 2),
    );
    expect(await within(bar).findByText('Cancelled')).toBeInTheDocument();
  });
});

describe('suite editor', () => {
  it('suite members past the first 100 tests keep their names, and search finds more', async () => {
    installFakeApi({
      'GET /api/suites/x1': () => ({
        body: {
          id: 'x1',
          name: 'Nightly',
          description: '',
          members: [
            { kind: 'test-case', id: 't1' },
            { kind: 'workflow', id: 'w150' },
          ],
          ...stamps,
        },
      }),
      'GET /api/workflows/w150': () => ({ body: { ...WORKFLOW, id: 'w150', name: 'Old pay' } }),
      'GET /api/tests': (call) => ({
        body: call.path.includes('q=Refund')
          ? { tests: [testSummary('w151', 'workflow', 'Refund order')], total: 1 }
          : { tests: [testSummary('t1', 'test-case', 'List orders')], total: 150 },
      }),
      'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    });
    await renderApp('/tests/x1?kind=suite');
    const u = userEvent.setup();
    const members = await within(main()).findByRole('list', { name: 'Members' });
    expect(await within(members).findByRole('link', { name: 'Old pay' })).toBeInTheDocument();
    expect(within(members).queryByText('A deleted test')).toBeNull();
    await u.type(within(main()).getByRole('searchbox', { name: 'Find a test' }), 'Refund');
    const picker = within(main()).getByRole('combobox', { name: 'Add a test' });
    await within(picker).findByRole('option', { name: /Refund order/ });
    await u.selectOptions(picker, 'workflow:w151');
    await u.click(within(main()).getByRole('button', { name: 'Add' }));
    expect(
      within(members)
        .getAllByRole('listitem')
        .map((li) => li.dataset.memberName),
    ).toEqual(['List orders', 'Old pay', 'Refund order']);
  });

  it('suite members run in order', async () => {
    const api = installFakeApi({
      'GET /api/suites/x1': () => ({
        body: {
          id: 'x1',
          name: 'Nightly',
          description: '',
          members: [{ kind: 'test-case', id: 't1' }],
          ...stamps,
        },
      }),
      'PATCH /api/suites/x1': (call) => ({
        body: {
          id: 'x1',
          name: 'Nightly',
          description: '',
          ...(call.body as object),
          ...stamps,
          updatedAt: '2026-12-27T09:30:00.000Z',
        },
      }),
      'GET /api/tests': () => ({
        body: {
          tests: [
            testSummary('t1', 'test-case', 'List orders'),
            testSummary('w2', 'workflow', 'Pay'),
            testSummary('x1', 'suite', 'Nightly'),
          ],
          total: 3,
        },
      }),
      'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r1' } }),
      'GET /api/runs/r1': () => ({
        body: {
          ...runSummary('running', { kind: 'suite' }),
          steps: [],
          children: [],
          resume: null,
          resumedFrom: null,
        },
      }),
    });
    await renderApp('/tests/x1?kind=suite');
    const u = userEvent.setup();
    const members = await within(main()).findByRole('list', { name: 'Members' });
    const picker = within(main()).getByRole('combobox', { name: 'Add a test' });
    await within(picker).findByRole('option', { name: /Pay/ });
    // a suite cannot hold suites, itself included, nor a test it already has
    expect(within(picker).queryByRole('option', { name: /Nightly/ })).toBeNull();
    expect(within(picker).queryByRole('option', { name: /List orders/ })).toBeNull();
    await u.selectOptions(picker, 'workflow:w2');
    await u.click(within(main()).getByRole('button', { name: 'Add' }));
    await u.click(within(main()).getByRole('button', { name: 'Move Pay up' }));
    const names = () =>
      within(members)
        .getAllByRole('listitem')
        .map((li) => li.getAttribute('data-member-name'));
    expect(names()).toEqual(['Pay', 'List orders']);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        members: [
          { kind: 'workflow', id: 'w2' },
          { kind: 'test-case', id: 't1' },
        ],
      }),
    );
    await u.click(within(main()).getByRole('button', { name: /^Run/ }));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    act(() =>
      FakeEventSource.latest().emit(
        {
          type: 'child-complete',
          run: runSummary('passed', { id: 'r2', kind: 'workflow', refId: 'w2', refName: 'Pay' }),
        },
        1,
      ),
    );
    const pay = within(members).getAllByRole('listitem')[0];
    if (!pay) throw new Error('no row');
    expect(within(pay).getByText('Passed')).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
      target: { kind: 'suite', id: 'x1' },
    });
  });
});
