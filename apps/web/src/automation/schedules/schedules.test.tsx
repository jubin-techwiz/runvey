import { PRODUCTION_CONFIRM } from '@runvey/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type FakeCall,
  type FakeHandler,
  installFakeApi,
  PERSONAL_WORKSPACE,
} from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

const NIGHTLY = {
  id: 'sc1',
  name: 'Nightly checkout',
  description: '',
  enabled: true,
  target: { kind: 'suite', id: 'su1' },
  targetName: 'Checkout smoke',
  targetMissing: false,
  environmentId: LIVE.id,
  cron: '0 9 * * 1-5',
  timezone: 'Europe/London',
  overlap: 'skip',
  catchUp: 'skip',
  retention: { keepRuns: 50, keepFailedDays: 30 },
  notify: { channelIds: [], on: 'state-change', afterFailures: 1 },
  nextRunAt: '2027-01-04T09:00:00.000Z',
  lastRun: { runId: 'r9', status: 'failed', at: '2026-12-31T09:00:00.000Z' },
  consecutiveFailures: 3,
  alertState: 'failing',
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
} as const;

const ORPHAN = {
  ...NIGHTLY,
  id: 'sc2',
  name: 'Old login check',
  enabled: false,
  target: { kind: 'test-case', id: 'gone' },
  targetName: null,
  targetMissing: true,
  environmentId: STAGING.id,
  cron: '*/15 * * * *',
  nextRunAt: null,
  lastRun: null,
  consecutiveFailures: 0,
  alertState: 'ok',
} as const;

const SUITE = {
  id: 'su1',
  kind: 'suite',
  name: 'Checkout smoke',
  tags: [],
  detail: '3 tests',
  apiId: null,
  lastRun: null,
  updatedAt: '2026-12-27T00:00:00.000Z',
} as const;

const NEXT = [
  '2027-01-04T00:00:00.000Z',
  '2027-01-05T00:00:00.000Z',
  '2027-01-06T00:00:00.000Z',
  '2027-01-07T00:00:00.000Z',
  '2027-01-08T00:00:00.000Z',
];

const queryOf = (call: FakeCall) => new URL(call.path, 'http://x').searchParams;

function server(schedules: unknown[] = [], extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/schedules': () => ({ body: { schedules } }),
    'GET /api/tests': (call) => ({
      body:
        queryOf(call).get('kind') === 'suite'
          ? { tests: [SUITE], total: 1 }
          : { tests: [], total: 0 },
    }),
    'GET /api/alert-channels': () => ({ body: { channels: [], emailAvailable: false } }),
    'GET /api/schedules/preview': (call) =>
      queryOf(call).get('cron')?.startsWith('61')
        ? { body: { valid: false, message: 'The minute must be 0-59.' } }
        : { body: { valid: true, next: NEXT } },
    ...extra,
  });
}

const asViewer = {
  'GET /api/workspaces': () => ({
    body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
  }),
};

describe('schedules list', () => {
  it('starts empty, with what a schedule does and a way to add one', async () => {
    server();
    await renderApp('/automation');
    expect(
      await within(main()).findByRole('heading', { name: 'Run a suite every morning' }),
    ).toBeInTheDocument();
    expect(within(main()).getByRole('tab', { name: 'Schedules' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(main()).getAllByRole('link', { name: 'New schedule' }).length).toBeGreaterThan(0);
  });

  it('lists each schedule: what runs, when, its last result and its failing streak', async () => {
    server([NIGHTLY, ORPHAN]);
    await renderApp('/automation');
    const row = (await within(main()).findByRole('link', { name: 'Nightly checkout' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('Suite · Checkout smoke')).toBeInTheDocument();
    expect(within(row).getByText('Weekdays at 09:00')).toBeInTheDocument();
    expect(within(row).getByText('Europe/London')).toBeInTheDocument();
    expect(await within(row).findByText('Production')).toBeInTheDocument();
    expect(within(row).getByText('Failed')).toBeInTheDocument();
    expect(within(row).getByText('3 in a row')).toBeInTheDocument();
    const orphan = within(main())
      .getByRole('link', { name: 'Old login check' })
      .closest('tr') as HTMLElement;
    expect(within(orphan).getByText('Test deleted')).toBeInTheDocument();
    expect(within(orphan).getByText('*/15 * * * *')).toBeInTheDocument();
    expect(within(main()).getByText(/2 schedules/)).toBeInTheDocument();
  });

  it('Failing shows only the schedules that are failing', async () => {
    server([NIGHTLY, ORPHAN]);
    await renderApp('/automation');
    await within(main()).findByRole('link', { name: 'Nightly checkout' });
    await userEvent.setup().click(within(main()).getByRole('button', { name: 'Failing' }));
    expect(within(main()).queryByRole('link', { name: 'Old login check' })).toBeNull();
    expect(within(main()).getByRole('link', { name: 'Nightly checkout' })).toBeInTheDocument();
  });

  it('the switch pauses a schedule', async () => {
    const api = server([NIGHTLY], {
      'PATCH /api/schedules/sc1': ({ body }) => ({ body: { ...NIGHTLY, ...(body as object) } }),
    });
    await renderApp('/automation');
    const toggle = await within(main()).findByRole('switch', { name: 'Nightly checkout on' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await userEvent.setup().click(toggle);
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ enabled: false }),
    );
  });

  it('turning a production schedule back on asks first', async () => {
    const api = server([{ ...NIGHTLY, enabled: false, nextRunAt: null }], {
      'PATCH /api/schedules/sc1': ({ body }) =>
        (body as { confirmProduction?: boolean }).confirmProduction
          ? { body: { ...NIGHTLY, enabled: true } }
          : { status: 409, body: { error: { code: 'CONFLICT', message: PRODUCTION_CONFIRM } } },
    });
    await renderApp('/automation');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('switch', { name: 'Nightly checkout on' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Turn this schedule on for production?',
    });
    await u.click(within(dialog).getByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([
        { enabled: true },
        { enabled: true, confirmProduction: true },
      ]),
    );
  });

  it('Run now while the schedule is running says so', async () => {
    server([NIGHTLY], {
      'POST /api/schedules/sc1/run': () => ({
        status: 409,
        body: {
          error: {
            code: 'CONFLICT',
            message: 'This schedule is running now. Wait for it to finish.',
          },
        },
      }),
    });
    await renderApp('/automation');
    await userEvent
      .setup()
      .click(await within(main()).findByRole('button', { name: 'Run Nightly checkout now' }));
    expect(
      await screen.findByText('This schedule is running now. Wait for it to finish.'),
    ).toBeInTheDocument();
  });

  it('a viewer sees schedules but cannot add, pause or run them', async () => {
    server([NIGHTLY], asViewer);
    await renderApp('/automation');
    const row = (await within(main()).findByRole('link', { name: 'Nightly checkout' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(main()).queryByRole('link', { name: 'New schedule' })).toBeNull();
    expect(within(main()).queryByRole('switch')).toBeNull();
    expect(within(main()).queryByRole('button', { name: /Run .* now/ })).toBeNull();
    expect(within(row).getByText('On')).toBeInTheDocument();
  });

  it('a viewer with no schedules is told an editor adds them', async () => {
    server([], asViewer);
    await renderApp('/automation');
    expect(
      await within(main()).findByText('You can see schedules here once an editor adds one.'),
    ).toBeInTheDocument();
  });
});

describe('new schedule', () => {
  const previewCalls = (api: { calls: FakeCall[] }) =>
    api.calls.filter((c) => c.path.startsWith('/api/schedules/preview'));

  it('starts in the browser’s time zone', async () => {
    server();
    await renderApp('/automation/schedules/new');
    expect(await within(main()).findByRole('combobox', { name: 'Time zone' })).toHaveValue(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it('a preset sets its expression and the preview lists the next 5 runs in the chosen zone', async () => {
    const api = server();
    await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('radio', { name: 'Weekdays at 09:00' }));
    const zone = within(main()).getByRole('combobox', { name: 'Time zone' });
    await u.clear(zone);
    await u.type(zone, 'Tokyo');
    await u.click(await screen.findByRole('option', { name: 'Asia/Tokyo' }));
    expect(zone).toHaveValue('Asia/Tokyo');
    await waitFor(() => {
      const last = queryOf(previewCalls(api).at(-1) as FakeCall);
      expect([last.get('cron'), last.get('timezone')]).toEqual(['0 9 * * 1-5', 'Asia/Tokyo']);
    });
    const preview = within(main()).getByRole('region', { name: 'Next 5 runs' });
    expect(within(preview).getByText('In Asia/Tokyo')).toBeInTheDocument();
    const items = await within(preview).findAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent('09:00');
  });

  it('the cron field links to its help section', async () => {
    server();
    await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('radio', { name: 'Custom' }));
    expect(
      within(main()).getByRole('link', { name: 'Learn more about cron expressions' }),
    ).toHaveAttribute('href', '/help/schedules#choose-when-it-runs');
  });

  it('a custom expression the server rejects shows its reason and blocks Save', async () => {
    server();
    await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('radio', { name: 'Custom' }));
    const cron = within(main()).getByRole('textbox', { name: 'Cron expression' });
    await u.clear(cron);
    await u.type(cron, '61 * * * *');
    expect(await within(main()).findByText('The minute must be 0-59.')).toBeInTheDocument();
    expect(cron).toHaveAttribute('aria-invalid', 'true');
    expect(within(main()).getByRole('button', { name: 'Save schedule' })).toBeDisabled();
    expect(
      within(main()).getByText('No runs to show. Fix the cron expression to see them.'),
    ).toBeInTheDocument();
  });

  it('never offers the environment picked in the header', async () => {
    server();
    await renderApp('/automation/schedules/new');
    const select = await within(main()).findByRole('combobox', { name: 'Environment' });
    await within(select).findByRole('option', { name: 'Live (protected)' });
    const labels = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual(['No environment', 'Staging', 'Live (protected)']);
  });

  it("offers the test's own environment only for a test or workflow, since a suite has none", async () => {
    server();
    const u = userEvent.setup();
    await renderApp('/automation/schedules/new');
    const select = await within(main()).findByRole('combobox', { name: 'Environment' });
    expect(within(main()).getByText(/A suite has no environment of its own/)).toBeInTheDocument();
    await u.click(within(main()).getByRole('radio', { name: 'Test' }));
    expect(within(select).getAllByRole('option')[0]).toHaveTextContent(
      "The test's own environment",
    );
    expect(within(main()).queryByText(/A suite has no environment of its own/)).toBeNull();
  });

  it('a protected environment asks before saving, then sends the confirmation', async () => {
    const api = server([], {
      'POST /api/schedules': ({ body }) => ({
        status: 201,
        body: { ...NIGHTLY, ...(body as object), id: 'sc9' },
      }),
    });
    const { router } = await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    await u.type(await within(main()).findByRole('textbox', { name: 'Name' }), 'Nightly checkout');
    await u.selectOptions(
      await within(main()).findByRole('combobox', { name: 'Suite' }),
      'Checkout smoke',
    );
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Environment' }), 'e2');
    expect(
      within(main()).getByText("Live is protected. You'll be asked to confirm when you save."),
    ).toBeInTheDocument();
    await u.click(within(main()).getByRole('radio', { name: 'Weekdays at 09:00' }));
    const save = within(main()).getByRole('button', { name: 'Save schedule' });
    await waitFor(() => expect(save).toBeEnabled());
    await u.click(save);
    const dialog = await screen.findByRole('alertdialog', { name: 'Run this schedule on Live?' });
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Save for Live' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.body).toMatchObject({
        name: 'Nightly checkout',
        target: { kind: 'suite', id: 'su1' },
        environmentId: 'e2',
        cron: '0 9 * * 1-5',
        confirmProduction: true,
      }),
    );
    expect(await screen.findByText(/^Saved\. The first run is/)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/automation'));
  });
});

describe('new schedule and what its environment lacks', () => {
  it('checks the chosen environment, or none for a suite with no environment', async () => {
    const api = server([], {
      'GET /api/environments/e2/check': () => ({
        body: { gaps: [{ kind: 'api', apiName: 'Orders API', uses: 3 }] },
      }),
      'GET /api/environments/none/check': () => ({
        body: { gaps: [{ kind: 'api', apiName: 'Orders API', uses: 3 }] },
      }),
    });
    await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    const m = main();
    await within(m).findByRole('option', { name: 'Checkout smoke' });
    await u.selectOptions(await within(m).findByRole('combobox', { name: 'Suite' }), 'su1');
    expect(
      await within(m).findByText('Pick an environment, or give Orders API a base URL.'),
    ).toBeInTheDocument();
    await u.selectOptions(within(m).getByRole('combobox', { name: 'Environment' }), LIVE.id);
    expect(
      await within(m).findByText('Live has no URL for Orders API, so 3 requests will fail.'),
    ).toBeInTheDocument();
    const paths = api.calls.map((c) => c.path);
    expect(paths).toContain('/api/environments/none/check?kind=suite&id=su1');
    expect(paths).toContain('/api/environments/e2/check?kind=suite&id=su1');
  });
});
