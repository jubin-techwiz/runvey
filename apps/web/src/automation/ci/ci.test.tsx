import { TOKEN_SHOWN_ONCE } from '@runvey/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const PREFIX = ['rv', 'pat', 'k3Qm4'].join('_');
// A made-up secret, assembled at run time so secret scanners don't flag the test.
const SECRET = [PREFIX, 'x'.repeat(38)].join('');

const TOKEN = {
  id: 't1',
  name: 'GitHub Actions · web app',
  scope: 'run',
  prefix: PREFIX,
  allowProduction: true,
  expiresAt: '2027-03-31T00:00:00.000Z',
  expired: false,
  lastUsedAt: '2026-12-31T09:14:00.000Z',
  createdBy: 'Olive Owner',
  createdAt: '2026-12-27T00:00:00.000Z',
} as const;

const OLD = {
  ...TOKEN,
  id: 't2',
  name: 'Old build server',
  prefix: ['rv', 'pat', 'Hd2cX'].join('_'),
  allowProduction: false,
  expiresAt: '2026-12-01T00:00:00.000Z',
  expired: true,
  lastUsedAt: null,
} as const;

function server(tokens: unknown[] = [], extra: Record<string, FakeHandler> = {}) {
  let list = [...tokens];
  return installFakeApi({
    'GET /api/api-tokens': () => ({ body: { tokens: list } }),
    'POST /api/api-tokens': ({ body }) => {
      const made = { ...TOKEN, id: 't9', ...(body as object), expired: false, lastUsedAt: null };
      list = [...list, made];
      return { status: 201, body: { token: made, secret: SECRET } };
    },
    ...extra,
  });
}

const asRole = (role: string) => ({
  'GET /api/workspaces': () => ({ body: { workspaces: [{ ...PERSONAL_WORKSPACE, role }] } }),
});

const openCi = async () => {
  await renderApp('/automation?tab=ci');
  return within(main()).findByRole('tabpanel', { name: 'CI' });
};

describe('CI tokens', () => {
  it('lists each token by prefix, scope, expiry and last use, and marks expired ones', async () => {
    server([TOKEN, OLD]);
    const panel = await openCi();
    const row = (await within(panel).findByText('GitHub Actions · web app')).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText(`${PREFIX}…`)).toBeInTheDocument();
    expect(within(row).getByText('Run')).toBeInTheDocument();
    expect(within(row).getByText('Can run on protected environments')).toBeInTheDocument();
    const old = within(panel).getByText('Old build server').closest('tr') as HTMLElement;
    expect(within(old).getByText('Expired')).toBeInTheDocument();
    expect(within(old).getByText('Never used')).toBeInTheDocument();
  });

  it('shows a new token once, with Copy, and forgets it when the dialog closes', async () => {
    const api = server();
    const panel = await openCi();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Create token' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a token' });
    await u.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'GitLab nightly');
    await u.click(within(dialog).getByRole('button', { name: 'Create token' }));
    expect(await within(dialog).findByText(SECRET)).toBeInTheDocument();
    expect(within(dialog).getByText(TOKEN_SHOWN_ONCE)).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'GitLab nightly',
      scope: 'run',
      expiresInDays: 90,
      allowProduction: false,
    });
    await u.click(within(dialog).getByRole('button', { name: 'Copy token' }));
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    await u.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(SECRET)).toBeNull();
    expect(await within(panel).findByText('GitLab nightly')).toBeInTheDocument();
  });

  it('"Never" has to be chosen, and says what it means', async () => {
    const api = server();
    const panel = await openCi();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Create token' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a token' });
    await u.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Forever');
    await u.selectOptions(within(dialog).getByRole('combobox', { name: 'Expires' }), 'never');
    expect(
      within(dialog).getByText('It stays valid until someone revokes it.'),
    ).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Create token' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.body).toMatchObject({
        expiresInDays: null,
      }),
    );
  });

  it('revoking asks first', async () => {
    const api = server([TOKEN], { 'DELETE /api/api-tokens/t1': () => ({ body: { ok: true } }) });
    const panel = await openCi();
    const u = userEvent.setup();
    await u.click(
      await within(panel).findByRole('button', { name: 'Revoke GitHub Actions · web app' }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Revoke GitHub Actions · web app?',
    });
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Revoke token' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('an editor sees tokens but cannot create or revoke them', async () => {
    server([TOKEN], asRole('editor'));
    const panel = await openCi();
    await within(panel).findByText('GitHub Actions · web app');
    expect(within(panel).queryByRole('button', { name: 'Create token' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: /^Revoke/ })).toBeNull();
    expect(within(panel).getByText('Only admins create or revoke tokens.')).toBeInTheDocument();
  });

  it('the pipeline snippet names what to run and never holds a token', async () => {
    server([], {
      'GET /api/tests': () => ({
        body: {
          tests: [
            {
              id: 'su1',
              kind: 'suite',
              name: 'Checkout smoke',
              tags: [],
              detail: '3 tests',
              apiId: null,
              lastRun: null,
              updatedAt: '2026-12-27T00:00:00.000Z',
            },
          ],
          total: 1,
        },
      }),
    });
    const panel = await openCi();
    const u = userEvent.setup();
    await u.selectOptions(
      await within(panel).findByRole('combobox', { name: 'What to run' }),
      'Suite · Checkout smoke',
    );
    await u.click(within(panel).getByRole('button', { name: 'GitHub Actions' }));
    const code = within(panel).getByLabelText('Pipeline snippet');
    expect(code).toHaveTextContent("runvey-ci.sh suite 'Checkout smoke'");
    expect(code).toHaveTextContent('secrets.RUNVEY_TOKEN');
  });
});

describe('the pipeline snippet and what its environment lacks', () => {
  const FLOW = {
    id: 'w1',
    kind: 'workflow',
    name: 'Admin refunds the order',
    tags: [],
    detail: '4 steps',
    apiId: null,
    lastRun: null,
    updatedAt: '2026-12-27T00:00:00.000Z',
  };
  const WORKFLOW = {
    id: 'w1',
    name: 'Admin refunds the order',
    description: '',
    tags: [],
    version: 1,
    lastChange: null,
    environmentId: 'e2',
    variables: [],
    steps: [],
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
  };
  const nameGap = () => ({ body: { gaps: [{ kind: 'name', name: 'admin', uses: 1 }] } });

  it("checks the chosen environment, or the test's own", async () => {
    const api = server([], {
      'GET /api/tests': () => ({ body: { tests: [FLOW], total: 1 } }),
      'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
      'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
      'GET /api/environments/e1/check': nameGap,
      'GET /api/environments/e2/check': () => ({ body: { gaps: [] } }),
    });
    const panel = await openCi();
    // Its own environment (Live) has everything.
    await waitFor(() =>
      expect(api.calls.map((c) => c.path)).toContain(
        '/api/environments/e2/check?kind=workflow&id=w1',
      ),
    );
    expect(within(panel).queryByText(/defines/)).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(within(panel).getByRole('combobox', { name: 'Environment' }), 'e1');
    expect(
      await within(panel).findByText('Nothing in Staging defines {{admin}}.'),
    ).toBeInTheDocument();
  });
});
