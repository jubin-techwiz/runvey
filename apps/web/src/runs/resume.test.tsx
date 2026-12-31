import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

// Continuing a failed workflow run from its failed step, and how a continued run reads.

const main = () => screen.getByRole('main');
const STEPS = [
  runStep({ index: 0, stepId: 's1', name: 'Sign in' }),
  runStep({ index: 1, stepId: 's2', name: 'Get pet' }),
  runStep({ index: 2, stepId: 's3', name: 'Pay', status: 'failed' }),
];
const FAILED = runDetail({ resume: { available: true, stepIndex: 2, stepName: 'Pay' } }, STEPS);
const resumeCalls = (api: ReturnType<typeof server>) =>
  api.calls.filter((c) => c.method === 'POST' && c.path === '/api/runs/r48/resume');

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/runs/r48': () => ({ body: FAILED }),
    'POST /api/runs/r48/resume': () => ({ status: 202, body: { runId: 'r49' } }),
    'GET /api/runs/r49': () => ({
      body: runDetail({ id: 'r49', runNumber: 49, status: 'running' }),
    }),
    ...extra,
  });
}

describe('re-run from the failed step', () => {
  it('a failed workflow run offers Re-run from its failed step and opens the new run', async () => {
    const api = server();
    const { router } = await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-run from step 3' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs/r49'));
    expect(resumeCalls(api)).toHaveLength(1);
    expect(resumeCalls(api)[0]?.body).toEqual({});
  });

  it('an unavailable resume explains why', async () => {
    const reason =
      "Step 3 comes after a browser step, whose page and sign-in can't be restored. Re-run the whole workflow.";
    const api = server({
      'GET /api/runs/r48': () => ({
        body: runDetail({ resume: { available: false, reason } }, STEPS),
      }),
    });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    const button = await within(main()).findByRole('button', { name: 'Re-run from step 3' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(`Can't re-run from step 3. ${reason}`);
    expect(within(main()).getByText(reason)).toBeInTheDocument();
    await u.click(button);
    expect(resumeCalls(api)).toHaveLength(0);
  });

  it('a passed run gets no resume button', async () => {
    server({
      'GET /api/runs/r48': () => ({ body: runDetail({ status: 'passed', failure: null }, STEPS) }),
    });
    await renderApp('/runs/r48');
    await within(main()).findByRole('button', { name: 'Re-run on Staging' });
    expect(within(main()).queryByRole('button', { name: /Re-run from step/ })).toBeNull();
  });

  it('a viewer gets no resume button', async () => {
    server({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/runs/r48');
    await within(main()).findByRole('heading', { name: /Checkout flow #48/ });
    expect(within(main()).queryByRole('button', { name: /Re-run from step/ })).toBeNull();
  });

  it('reused steps link to the run they came from', async () => {
    const reused = { runId: 'r48', runNumber: 48 };
    server({
      'GET /api/runs/r50': () => ({
        body: runDetail(
          {
            id: 'r50',
            runNumber: 50,
            status: 'passed',
            failure: null,
            resumedFrom: { runId: 'r48', runNumber: 48, stepIndex: 2 },
          },
          [
            runStep({ index: 0, stepId: 's1', name: 'Sign in', status: 'skipped', reused }),
            runStep({ index: 1, stepId: 's2', name: 'Get pet', status: 'skipped', reused }),
            runStep({ index: 2, stepId: 's3', name: 'Pay' }),
          ],
        ),
      }),
    });
    const { router } = await renderApp('/runs/r50');
    const u = userEvent.setup();
    const summary = await within(main()).findByRole('region', { name: 'Run summary' });
    expect(summary).toHaveTextContent('Continued from run #48 at step 3');
    const timeline = within(main()).getByRole('list', { name: 'Steps' });
    const signIn = within(timeline).getByRole('button', { name: /Sign in/ });
    expect(signIn).toHaveTextContent('Reused');
    expect(within(timeline).getAllByRole('link', { name: 'Reused from run #48' })).toHaveLength(2);
    await u.click(signIn);
    const detail = within(main()).getByRole('region', { name: 'Step 1 · Sign in' });
    expect(within(detail).getByText(/wasn't sent again/)).toBeInTheDocument();
    await u.click(within(summary).getByRole('link', { name: 'run #48' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs/r48'));
  });

  it('a protected environment is confirmed first', async () => {
    const api = server({
      'GET /api/runs/r48': () => ({
        body: runDetail(
          {
            environment: { id: 'e2', name: 'Live', protected: true },
            resume: { available: true, stepIndex: 2, stepName: 'Pay' },
          },
          STEPS,
        ),
      }),
    });
    const { router } = await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-run from step 3' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(resumeCalls(api)).toHaveLength(0);
    await u.click(within(dialog).getByRole('button', { name: 'Run on Live' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs/r49'));
    expect(resumeCalls(api)[0]?.body).toEqual({ confirmProduction: true });
  });
});
