import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runSummary } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

const SCHEDULE = {
  id: 'sc1',
  name: 'Nightly smoke',
  description: '',
  enabled: true,
  target: { kind: 'suite', id: 'su1' },
  targetName: 'Checkout smoke',
  targetMissing: false,
  environmentId: STAGING.id,
  cron: '0 2 * * *',
  timezone: 'Europe/London',
  overlap: 'skip',
  catchUp: 'skip',
  retention: { keepRuns: 50, keepFailedDays: 30 },
  notify: { channelIds: ['ch1'], on: 'state-change', afterFailures: 1 },
  nextRunAt: '2027-01-01T02:00:00.000Z',
  lastRun: { runId: 'r409', status: 'failed', at: '2026-12-31T02:00:00.000Z' },
  consecutiveFailures: 3,
  alertState: 'failing',
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
} as const;

const scheduled = { type: 'schedule', refId: 'sc1', name: 'Nightly smoke' };

const RUNS = [
  runSummary({
    id: 'r409',
    runNumber: 409,
    kind: 'suite',
    trigger: scheduled,
    startedBy: null,
    startedAt: '2026-12-31T02:00:00.000Z',
    createdAt: '2026-12-31T02:00:00.000Z',
    counts: { total: 12, passed: 11, failed: 1, skipped: 0 },
  }),
  runSummary({
    id: 'r396',
    runNumber: 396,
    kind: 'suite',
    trigger: scheduled,
    startedBy: null,
    startedAt: '2026-12-29T02:00:00.000Z',
    createdAt: '2026-12-29T02:00:00.000Z',
    alerts: [
      {
        channelId: 'ch1',
        channelName: '#qa-alerts',
        kind: 'failed',
        ok: true,
        at: '2026-12-29T02:05:00.000Z',
      },
      {
        channelId: 'ch2',
        channelName: 'QA leads',
        kind: 'failed',
        ok: false,
        error: 'the SMTP server refused the login',
        at: '2026-12-29T02:05:00.000Z',
      },
    ],
  }),
];

const EVENTS = [
  {
    id: 'ev1',
    kind: 'skipped',
    at: '2026-12-30T02:00:00.000Z',
    reason: 'Skipped: the previous run was still going.',
  },
  {
    id: 'ev2',
    kind: 'missed',
    at: '2026-12-27T02:00:00.000Z',
    reason: "Missed: Runvey wasn't running at 02:00.",
  },
];

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/schedules/sc1': () => ({ body: SCHEDULE }),
    'GET /api/schedules/sc1/events': () => ({ body: { events: EVENTS } }),
    'GET /api/runs': () => ({ body: { runs: RUNS, total: RUNS.length } }),
    ...extra,
  });
}

const historyRows = async () => {
  const table = await within(main()).findByRole('table', { name: 'History' });
  await within(table).findByRole('link', { name: 'Run #409' });
  return within(table).getAllByRole('row').slice(1);
};

describe('schedule detail', () => {
  it('asks for this schedule’s own runs', async () => {
    const api = server();
    await renderApp('/automation/schedules/sc1');
    await historyRows();
    const runsCall = api.calls.find((c) => c.path.startsWith('/api/runs'));
    const q = new URL(runsCall?.path ?? '', 'http://x').searchParams;
    expect([q.get('trigger'), q.get('triggerRefId')]).toEqual(['schedule', 'sc1']);
  });

  it('merges runs and skipped or missed entries, newest first', async () => {
    server();
    await renderApp('/automation/schedules/sc1');
    const rows = await historyRows();
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Run #409'),
      expect.stringContaining('Skipped: the previous run was still going.'),
      expect.stringContaining('Run #396'),
      expect.stringContaining("Missed: Runvey wasn't running at 02:00."),
    ]);
  });

  it('a run row links to its run and shows the alerts it sent', async () => {
    server();
    await renderApp('/automation/schedules/sc1');
    const rows = await historyRows();
    const row = rows[2] as HTMLElement;
    expect(within(row).getByRole('link', { name: 'Run #396' })).toHaveAttribute(
      'href',
      '/runs/r396',
    );
    expect(within(row).getByText('#qa-alerts: started failing')).toBeInTheDocument();
    expect(
      within(row).getByText("QA leads didn't arrive: the SMTP server refused the login"),
    ).toBeInTheDocument();
  });

  it('shows the next run, what runs and the failing streak', async () => {
    server();
    await renderApp('/automation/schedules/sc1');
    expect(
      await within(main()).findByRole('heading', { level: 1, name: 'Nightly smoke' }),
    ).toBeInTheDocument();
    expect(within(main()).getByText('Failing · 3 in a row')).toBeInTheDocument();
    expect(within(main()).getByText('Every day at 02:00')).toBeInTheDocument();
    expect(within(main()).getByText(/Suite · Checkout smoke/)).toBeInTheDocument();
  });

  it('Filter to skipped and missed hides the runs', async () => {
    server();
    await renderApp('/automation/schedules/sc1');
    await historyRows();
    await userEvent
      .setup()
      .click(within(main()).getByRole('button', { name: 'Skipped and missed' }));
    const table = within(main()).getByRole('table', { name: 'History' });
    expect(within(table).queryByRole('link', { name: /Run #/ })).toBeNull();
    expect(within(table).getAllByRole('row')).toHaveLength(3);
  });

  it('deleting asks first, then returns to the list', async () => {
    const api = server({ 'DELETE /api/schedules/sc1': () => ({ body: { ok: true } }) });
    const { router } = await renderApp('/automation/schedules/sc1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Nightly smoke?' });
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Delete schedule' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/automation'));
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true);
  });

  it('deleting while it runs shows why, and keeps the dialog open', async () => {
    server({
      'DELETE /api/schedules/sc1': () => ({
        status: 409,
        body: {
          error: {
            code: 'CONFLICT',
            message: 'This schedule is running now. Wait for it to finish.',
          },
        },
      }),
    });
    await renderApp('/automation/schedules/sc1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Nightly smoke?' });
    await u.click(within(dialog).getByRole('button', { name: 'Delete schedule' }));
    expect(
      await within(dialog).findByText('This schedule is running now. Wait for it to finish.'),
    ).toBeInTheDocument();
  });

  it('Edit opens the form with the schedule filled in', async () => {
    server({ 'GET /api/tests': () => ({ body: { tests: [], total: 0 } }) });
    await renderApp('/automation/schedules/sc1');
    await userEvent.setup().click(await within(main()).findByRole('link', { name: 'Edit' }));
    expect(await within(main()).findByRole('textbox', { name: 'Name' })).toHaveValue(
      'Nightly smoke',
    );
    expect(within(main()).getByRole('radio', { name: 'Every day at 09:00' })).not.toBeChecked();
    expect(within(main()).getByRole('radio', { name: 'Custom' })).toBeChecked();
  });
});
