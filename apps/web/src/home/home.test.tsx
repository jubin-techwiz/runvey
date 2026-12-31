import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { renderApp } from '@/test/render.tsx';
import { runSummary } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

const totals = (over: object = {}) => ({
  runs: 186,
  passed: 169,
  failed: 17,
  passPercent: 91,
  avgDurationMs: 4200,
  ...over,
});

const trend = Array.from({ length: 14 }, (_, i) => ({
  date: `2026-12-${String(14 + i).padStart(2, '0')}`,
  passed: 10 + i,
  failed: i % 3,
}));

const home = (over: object = {}) => ({
  since: '2026-12-26T18:40:00.000Z',
  newFailures: [runSummary()],
  totals: totals(),
  previous: totals({ runs: 174, passed: 153, failed: 21, passPercent: 88, avgDurationMs: 3900 }),
  trend,
  recent: [
    runSummary(),
    runSummary({
      id: 'r14',
      refName: 'Get order by id',
      kind: 'test-case',
      runNumber: 14,
      status: 'passed',
      failure: null,
    }),
  ],
  slowestEndpoints: [{ method: 'POST', path: '/payments', maxMs: 2800 }],
  checklist: { hasApi: true, hasTest: true, hasRun: true, hasSchedule: true },
  schedules: [],
  ...over,
});

describe('Home', () => {
  it('shows failures since the last visit and marks the visit', async () => {
    const api = installFakeApi({ 'GET /api/home': () => ({ body: home() }) });
    await renderApp('/');
    const attention = await within(main()).findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByRole('link', { name: /Checkout flow/ })).toHaveAttribute(
      'href',
      '/runs/r48',
    );
    expect(
      within(attention).getByText(/Step 3 › Pay: expected status 200, got 402/),
    ).toBeInTheDocument();
    const tz = -new Date().getTimezoneOffset();
    expect(api.calls.find((c) => c.path.startsWith('/api/home?'))?.path).toBe(`/api/home?tz=${tz}`);
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.method === 'POST' && c.path === '/api/home/seen'),
      ).toHaveLength(1),
    );
    const recent = within(main()).getByRole('table', { name: 'Recent runs' });
    expect(within(recent).getByRole('link', { name: /Get order by id #14/ })).toBeInTheDocument();
    expect(within(main()).getByRole('table', { name: 'Slowest endpoints' })).toHaveTextContent(
      '/payments',
    );
  });

  it('says when nothing failed', async () => {
    installFakeApi({ 'GET /api/home': () => ({ body: home({ newFailures: [] }) }) });
    await renderApp('/');
    const attention = await within(main()).findByRole('region', { name: 'Needs attention' });
    expect(
      within(attention).getByText('Nothing failed since your last visit.'),
    ).toBeInTheDocument();
  });

  it('checklist follows progress and hides when done', async () => {
    installFakeApi({
      'GET /api/home': () => ({
        body: home({
          checklist: { hasApi: true, hasTest: false, hasRun: false, hasSchedule: false },
        }),
      }),
    });
    await renderApp('/');
    const list = await within(main()).findByRole('region', { name: 'Getting started' });
    expect(within(list).getByText('1 of 4 done')).toBeInTheDocument();
    const items = within(list).getAllByRole('listitem');
    expect(within(items[0] as HTMLElement).getByText('Done')).toBeInTheDocument();
    expect(
      within(items[1] as HTMLElement).getByRole('link', { name: 'Create a test' }),
    ).toHaveAttribute('href', '/tests');
    expect(
      within(items[3] as HTMLElement).getByRole('link', { name: 'Schedule it' }),
    ).toHaveAttribute('href', '/automation/schedules/new');
    // all done: the checklist goes away
    cleanup();
    installFakeApi({ 'GET /api/home': () => ({ body: home() }) });
    await renderApp('/');
    await within(main()).findByRole('region', { name: 'Needs attention' });
    expect(within(main()).queryByRole('region', { name: 'Getting started' })).toBeNull();
  });

  it('"Schedule it" is ticked once a schedule exists', async () => {
    installFakeApi({
      'GET /api/home': () => ({
        body: home({
          checklist: { hasApi: true, hasTest: true, hasRun: false, hasSchedule: true },
        }),
      }),
    });
    await renderApp('/');
    const list = await within(main()).findByRole('region', { name: 'Getting started' });
    const items = within(list).getAllByRole('listitem');
    expect(within(items[3] as HTMLElement).getByText('Done')).toBeInTheDocument();
    expect(within(list).getByText('3 of 4 done')).toBeInTheDocument();
  });

  it('the Schedules card lists failing schedules first, with their streak', async () => {
    installFakeApi({
      'GET /api/home': () => ({
        body: home({
          schedules: [
            {
              id: 'sc1',
              name: 'Nightly smoke',
              enabled: true,
              nextRunAt: '2027-01-01T02:00:00.000Z',
              lastStatus: 'failed',
              consecutiveFailures: 3,
            },
            {
              id: 'sc2',
              name: 'Morning API check',
              enabled: true,
              nextRunAt: '2027-01-01T09:00:00.000Z',
              lastStatus: 'passed',
              consecutiveFailures: 0,
            },
          ],
        }),
      }),
    });
    await renderApp('/');
    const card = await within(main()).findByRole('region', { name: 'Schedules' });
    const items = within(card).getAllByRole('listitem');
    expect(
      within(items[0] as HTMLElement).getByRole('link', { name: 'Nightly smoke' }),
    ).toHaveAttribute('href', '/automation/schedules/sc1');
    expect(within(items[0] as HTMLElement).getByText('3 failed in a row')).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText('Passed')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'All schedules' })).toHaveAttribute(
      'href',
      '/automation',
    );
  });

  it('with no schedules, the Schedules card offers one', async () => {
    installFakeApi({ 'GET /api/home': () => ({ body: home() }) });
    await renderApp('/');
    const card = await within(main()).findByRole('region', { name: 'Schedules' });
    expect(within(card).getByRole('link', { name: 'New schedule' })).toHaveAttribute(
      'href',
      '/automation/schedules/new',
    );
  });

  it('trend has a table alternative', async () => {
    installFakeApi({ 'GET /api/home': () => ({ body: home() }) });
    await renderApp('/');
    const chart = await within(main()).findByRole('img', {
      name: /Passed and failed runs per day/,
    });
    expect(chart.tagName.toLowerCase()).toBe('svg');
    const table = within(main()).getByRole('table', { name: 'Runs per day' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(15);
    expect(
      within(rows[14] as HTMLElement)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['27 Dec', '23', '1']);
  });

  it('pass rate says when history is short', async () => {
    installFakeApi({ 'GET /api/home': () => ({ body: home({ previous: null }) }) });
    await renderApp('/');
    const stats = await within(main()).findByRole('region', { name: 'Last 14 days' });
    expect(within(stats).getByText('91%')).toBeInTheDocument();
    expect(within(stats).getAllByText('Not enough history yet').length).toBeGreaterThan(0);
  });

  it('pass rate compares with the 14 days before', async () => {
    installFakeApi({ 'GET /api/home': () => ({ body: home() }) });
    await renderApp('/');
    const stats = await within(main()).findByRole('region', { name: 'Last 14 days' });
    expect(within(stats).getByText('Up 3 points')).toBeInTheDocument();
    expect(within(stats).getByText('12 more')).toBeInTheDocument();
    expect(within(stats).getByText('4 fewer')).toBeInTheDocument();
  });
});
