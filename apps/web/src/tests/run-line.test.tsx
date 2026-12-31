import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';
import { runLine } from './run-line.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const stamps = { createdAt: '2026-12-27T09:00:00.000Z', updatedAt: '2026-12-27T09:00:00.000Z' };

const workflow = (environmentId: string | null) => ({
  id: 'w1',
  name: 'Checkout',
  description: '',
  tags: [],
  version: 1,
  lastChange: null,
  environmentId,
  variables: [],
  steps: [],
  ...stamps,
});

const testCase = (environmentId: string | null) => ({
  id: 't1',
  name: 'Get order',
  description: '',
  tags: [],
  apiId: null,
  environmentId,
  request: { method: 'GET', url: '/orders', pathParams: {}, query: {}, headers: {} },
  assertions: [],
  ...stamps,
});

function server(selected: string | null, extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: selected } }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
    ...extra,
  });
}

const runButton = () => within(main()).findByRole('button', { name: 'Run' });

describe('run line', () => {
  it('reads the same everywhere', () => {
    expect(runLine({ name: 'Staging' }, 'item', 'workflow')).toBe(
      'Runs on Staging · set on this workflow',
    );
    expect(runLine({ name: 'Staging' }, 'item', 'test-case')).toBe(
      'Runs on Staging · set on this test',
    );
    expect(runLine({ name: 'Staging' }, 'selected', 'workflow')).toBe(
      'Runs on Staging · selected in the header',
    );
    expect(runLine({ name: 'QA' }, 'explicit', 'workflow')).toBe(
      'Runs on QA · chosen for this run',
    );
    expect(runLine(null, 'none', 'workflow')).toBe('Runs with no environment');
  });

  it('a workflow with its own environment says so next to Run', async () => {
    server('e1', { 'GET /api/workflows/w1': () => ({ body: workflow('e2') }) });
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    expect(await runButton()).toHaveAccessibleDescription('Runs on Live · set on this workflow');
    await u.click(within(main()).getByRole('button', { name: 'set on this workflow' }));
    expect(within(main()).getByRole('tab', { name: 'Settings' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it("with none of its own it names the header's, and says so", async () => {
    server('e1', { 'GET /api/test-cases/t1': () => ({ body: testCase(null) }) });
    await renderApp('/tests/t1?kind=test-case');
    expect(await runButton()).toHaveAccessibleDescription(
      'Runs on Staging · selected in the header',
    );
  });

  it('with no environment anywhere it says so', async () => {
    server(null, { 'GET /api/test-cases/t1': () => ({ body: testCase(null) }) });
    await renderApp('/tests/t1?kind=test-case');
    await waitFor(async () =>
      expect(await runButton()).toHaveAccessibleDescription('Runs with no environment'),
    );
  });

  it('Re-run names the environment it will use', async () => {
    server('e1', {
      'GET /api/runs/r48': () => ({
        body: runDetail(
          {
            environment: { id: 'e1', name: 'Staging', protected: false },
            environmentSource: 'explicit',
          },
          [runStep()],
        ),
      }),
    });
    await renderApp('/runs/r48');
    expect(await within(main()).findByRole('button', { name: 'Re-run on Staging' })).toBeVisible();
    const summary = within(main()).getByRole('region', { name: 'Run summary' });
    expect(within(summary).getByText(/Staging · chosen for this run/)).toBeInTheDocument();
  });

  it('Re-run on another environment opens the chooser', async () => {
    const api = server('e1', {
      'GET /api/runs/r48': () => ({
        body: runDetail({ environment: { id: 'e1', name: 'Staging', protected: false } }, [
          runStep(),
        ]),
      }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r49' } }),
      'GET /api/runs/r49': () => ({ body: runDetail({ id: 'r49', runNumber: 49 }) }),
    });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'More ways to re-run' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Re-run on another environment…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Choose an environment' });
    await u.selectOptions(within(dialog).getByLabelText('Environment'), '');
    await u.click(within(dialog).getByRole('button', { name: 'Run' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
        target: { kind: 'workflow', id: 'w1' },
        environmentId: null,
      }),
    );
  });
});
