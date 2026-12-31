import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runSummary } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

const SCHEDULED = runSummary({
  id: 'r409',
  runNumber: 409,
  refName: 'Checkout smoke',
  trigger: { type: 'schedule', refId: 'sc1', name: 'Nightly smoke' },
  startedBy: null,
});
const FROM_CI = runSummary({
  id: 'r410',
  runNumber: 410,
  refName: 'Pet store',
  trigger: { type: 'ci', refId: 't1', name: 'GitHub Actions' },
  startedBy: null,
});

describe('run origin', () => {
  it('the Origin filter sets ?trigger= and asks the server for those runs', async () => {
    const api = installFakeApi({
      'GET /api/runs': () => ({ body: { runs: [SCHEDULED], total: 1 } }),
    });
    const { router } = await renderApp('/runs');
    await userEvent
      .setup()
      .selectOptions(await within(main()).findByRole('combobox', { name: 'Origin' }), 'Scheduled');
    await waitFor(() =>
      expect((router.state.location.search as { trigger?: string }).trigger).toBe('schedule'),
    );
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) => c.path.startsWith('/api/runs?') && c.path.includes('trigger=schedule'),
        ),
      ).toBe(true),
    );
  });

  it('a scheduled run links to its schedule; a CI run names its token', async () => {
    installFakeApi({
      'GET /api/runs': () => ({ body: { runs: [SCHEDULED, FROM_CI], total: 2 } }),
    });
    await renderApp('/runs');
    expect(
      await within(main()).findByRole('link', { name: 'Scheduled · Nightly smoke' }),
    ).toHaveAttribute('href', '/automation/schedules/sc1');
    expect(within(main()).getByText('CI · GitHub Actions')).toBeInTheDocument();
  });

  it('a manual run reads Manual', async () => {
    installFakeApi({ 'GET /api/runs': () => ({ body: { runs: [runSummary()], total: 1 } }) });
    await renderApp('/runs');
    const table = await within(main()).findByRole('table', { name: 'Runs' });
    expect(within(table).getByText('Manual')).toBeInTheDocument();
  });

  it('a scheduled run’s detail says where it came from', async () => {
    installFakeApi({
      'GET /api/runs/r409': () => ({
        body: runDetail({
          id: 'r409',
          runNumber: 409,
          trigger: { type: 'schedule', refId: 'sc1', name: 'Nightly smoke' },
          startedBy: null,
        }),
      }),
    });
    await renderApp('/runs/r409');
    const summary = await within(main()).findByRole('region', { name: 'Run summary' });
    expect(
      await within(summary).findByRole('link', { name: 'Scheduled · Nightly smoke' }),
    ).toHaveAttribute('href', '/automation/schedules/sc1');
    expect(within(summary).queryByText(/Manual/)).toBeNull();
  });
});
