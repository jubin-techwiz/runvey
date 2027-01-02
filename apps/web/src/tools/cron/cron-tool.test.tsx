import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const main = () => screen.getByRole('main');
const runsIn = (scope: HTMLElement) =>
  within(within(scope).getByRole('region', { name: 'Next runs' })).getAllByRole('listitem');

function server() {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/schedules': () => ({ body: { schedules: [] } }),
    'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
    'GET /api/alert-channels': () => ({ body: { channels: [], emailAvailable: false } }),
    'GET /api/schedules/preview': () => ({ body: { valid: true, next: [] } }),
  });
}

describe('Cron Studio', () => {
  it('typing updates the explanation and runs', async () => {
    server();
    await renderApp('/tools/cron-studio#tz=UTC');
    const u = userEvent.setup();
    const expr = await within(main()).findByRole('textbox', { name: 'Cron expression' });
    await u.clear(expr);
    await u.type(expr, '30 2 * * 1-5');
    expect(within(main()).getByText('At 02:30, Monday through Friday')).toBeInTheDocument();
    expect(within(main()).getByText('Works in Runvey schedules')).toBeInTheDocument();
    const runs = runsIn(main());
    expect(runs).toHaveLength(6);
    expect(runs[0]).toHaveTextContent('02:30 UTC');
    await u.clear(expr);
    await u.type(expr, '0 25 * * *');
    expect(within(main()).getByText('Hour: 25 is out of range 0–23.')).toBeInTheDocument();
    expect(expr).toHaveAttribute('aria-invalid', 'true');
    expect(within(main()).getByRole('button', { name: 'Use in schedule' })).toBeDisabled();
  });

  it('the zone change shifts the times', async () => {
    server();
    await renderApp('/tools/cron-studio#e=0+9+*+*+*&tz=UTC&d=unix');
    const u = userEvent.setup();
    expect(runsIn(await screen.findByRole('main'))[0]).toHaveTextContent('09:00 UTC');
    const zone = within(main()).getByRole('combobox', { name: 'Time zone' });
    await u.clear(zone);
    await u.type(zone, 'Tokyo');
    await u.click(await screen.findByRole('option', { name: 'Asia/Tokyo' }));
    await waitFor(() => expect(runsIn(main())[0]).toHaveTextContent('00:00 UTC'));
  });

  it('the hash restores the state', async () => {
    server();
    const { router } = await renderApp(
      '/tools/cron-studio#e=0+0+9+*+*+MON-FRI&tz=Europe%2FLondon&d=spring',
    );
    expect(await within(main()).findByRole('textbox', { name: 'Cron expression' })).toHaveValue(
      '0 0 9 * * MON-FRI',
    );
    expect(within(main()).getByRole('combobox', { name: 'Dialect' })).toHaveValue('spring');
    expect(within(main()).getByRole('combobox', { name: 'Time zone' })).toHaveValue(
      'Europe/London',
    );
    expect(within(main()).getByText('At 09:00, Monday through Friday')).toBeInTheDocument();
    // Spring's seconds field isn't for Runvey schedules.
    expect(within(main()).getByText(/Not for Runvey schedules/)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Dialect' }), 'unix');
    const expr = within(main()).getByRole('textbox', { name: 'Cron expression' });
    await u.clear(expr);
    await u.type(expr, '15 8 * * *');
    await waitFor(() =>
      expect(router.history.location.hash).toBe('#e=15+8+*+*+*&tz=Europe%2FLondon&d=unix'),
    );
  });

  it('the builder and the expression follow each other', async () => {
    server();
    await renderApp('/tools/cron-studio#e=0+9+*+*+*&tz=UTC&d=unix');
    const u = userEvent.setup();
    const builder = await within(main()).findByRole('region', { name: 'Builder' });
    const hour = within(builder).getByRole('group', { name: 'Hour' });
    expect(within(hour).getByRole('button', { name: 'Specific' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await u.click(within(hour).getByRole('button', { name: 'Every N' }));
    const every = within(hour).getByRole('spinbutton', { name: 'Every how many hours' });
    await u.clear(every);
    await u.type(every, '6');
    expect(within(main()).getByRole('textbox', { name: 'Cron expression' })).toHaveValue(
      '0 */6 * * *',
    );
    await u.click(
      within(within(builder).getByRole('group', { name: 'Minute' })).getByRole('button', {
        name: 'Every',
      }),
    );
    expect(within(main()).getByRole('textbox', { name: 'Cron expression' })).toHaveValue(
      '* */6 * * *',
    );
  });

  it('Use in schedule fills the schedule form', async () => {
    server();
    await renderApp('/automation/schedules/new');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Open Cron Studio' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cron Studio' });
    const expr = await within(dialog).findByRole('textbox', { name: 'Cron expression' });
    expect(expr).toHaveValue('0 9 * * 1-5');
    await u.clear(expr);
    await u.type(expr, '45 6 * * 1');
    await u.click(within(dialog).getByRole('button', { name: 'Use in schedule' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(main()).getByRole('radio', { name: 'Custom' })).toBeChecked();
    expect(within(main()).getByRole('textbox', { name: 'Cron expression' })).toHaveValue(
      '45 6 * * 1',
    );
  });

  it('Use in schedule from the tool page starts a new schedule', async () => {
    server();
    const { router } = await renderApp('/tools/cron-studio#e=30+7+*+*+*&tz=Asia%2FTokyo&d=unix');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Use in schedule' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/automation/schedules/new'));
    expect(await within(main()).findByRole('textbox', { name: 'Cron expression' })).toHaveValue(
      '30 7 * * *',
    );
    expect(within(main()).getByRole('combobox', { name: 'Time zone' })).toHaveValue('Asia/Tokyo');
  });

  it('nothing is written to storage', async () => {
    server();
    await renderApp('/tools/cron-studio#tz=UTC');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const u = userEvent.setup();
    const expr = await within(main()).findByRole('textbox', { name: 'Cron expression' });
    await u.clear(expr);
    await u.type(expr, '*/10 * * * *');
    await u.click(within(main()).getByRole('button', { name: 'Show 10 more' }));
    expect(runsIn(main())).toHaveLength(16);
    expect(setItem).not.toHaveBeenCalled();
  });
});
