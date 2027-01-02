import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const SUITE = {
  id: 's1',
  name: 'Checkout regression',
  description: '',
  members: [],
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

const server = (gaps: unknown[]) =>
  installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/suites/s1': () => ({ body: SUITE }),
    'GET /api/environments/e1/check': () => ({ body: { gaps } }),
  });

describe('suite page and its environment', () => {
  it("says members don't use their own environment, and warns about gaps", async () => {
    const api = server([
      { kind: 'shared-fallback', apiNames: ['Orders API', 'Payments API'], uses: 4 },
    ]);
    await renderApp('/tests/s1?kind=suite');
    expect(
      await within(main()).findByText(
        "Every member runs on the suite's environment; a member's own environment doesn't apply.",
      ),
    ).toBeInTheDocument();
    expect(
      await within(main()).findByText(
        "Orders API and Payments API both use Staging's fallback URL. Give each its own URL.",
      ),
    ).toBeInTheDocument();
    expect(api.calls.map((c) => c.path)).toContain('/api/environments/e1/check?kind=suite&id=s1');
    expect(within(main()).getByRole('button', { name: 'Run' })).toBeEnabled();
  });

  it('nothing to warn about shows nothing', async () => {
    server([]);
    await renderApp('/tests/s1?kind=suite');
    await within(main()).findByText(/Every member runs on the suite's environment/);
    expect(within(main()).queryByText(/fallback URL|has no URL/)).toBeNull();
  });
});
