import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

// A workflow's History tab, restoring an older version, and a save that someone else's save
// overtook.

const main = () => screen.getByRole('main');
const T1 = '2026-12-27T09:00:00.000Z';
const T2 = '2026-12-30T10:14:00.000Z';
const apiStep = (id: string, name: string, url: string) => ({
  id,
  name,
  type: 'api',
  enabled: true,
  continueOnFailure: false,
  apiId: null,
  request: { method: 'GET', url, pathParams: {}, query: {}, headers: {} },
  assertions: [],
  extracts: [],
  poll: null,
});
const content = (name: string, steps: unknown[]) => ({
  name,
  description: '',
  tags: [],
  environmentId: null,
  variables: [],
  steps,
});
const change = (by: string | null, via: string, summary: string, at = T2) => ({
  at,
  by,
  via,
  summary,
});
const WORKFLOW = {
  id: 'w1',
  ...content('Pet checkout', [
    apiStep('s1', 'Sign in', '/auth/login'),
    apiStep('s2', 'Get pet', '/pet/{{petId}}'),
  ]),
  version: 3,
  lastChange: change('Jordan Lee', 'edited', "Changed Get pet's URL"),
  createdAt: T1,
  updatedAt: T2,
};
const V2 = content('Pet checkout', [
  apiStep('s1', 'Sign in', '/auth/login'),
  apiStep('s2', 'Get pet', '/pet/{{id}}'),
]);
const VERSIONS = {
  versions: [
    { version: 3, current: true, change: WORKFLOW.lastChange },
    {
      version: 2,
      current: false,
      change: change('Sam Patel', 'restored', 'Restored from version 1'),
    },
    { version: 1, current: false, change: null },
  ],
};
const RESTORED = {
  ...WORKFLOW,
  ...content('Pet checkout (old)', [apiStep('s9', 'Old step', '/old')]),
  version: 4,
  lastChange: change('Olive Owner', 'restored', 'Restored from version 2'),
  updatedAt: '2026-12-31T08:00:00.000Z',
};

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
    'GET /api/workflows/w1/versions': () => ({ body: VERSIONS }),
    'GET /api/workflows/w1/versions/2': () => ({
      body: { ...VERSIONS.versions[1], content: V2 },
    }),
    'POST /api/workflows/w1/versions/2/restore': () => ({
      body: { workflow: RESTORED, notice: null },
    }),
    'GET /api/runs': () => ({ body: { runs: [], total: 0 } }),
    'GET /api/tests': () => ({ body: { tests: [], total: 0 } }),
    ...extra,
  });
}
const openHistory = async () => {
  const u = userEvent.setup();
  await u.click(await within(main()).findByRole('tab', { name: 'History' }));
  const table = await within(main()).findByRole('table', { name: 'Versions' });
  return { u, table };
};
const rowOf = (table: HTMLElement, version: number) => {
  const row = within(table)
    .getAllByRole('row')
    .find((r) => within(r).queryByRole('button', { name: `Version ${version}` }));
  if (!row) throw new Error(`no row for version ${version}`);
  return row;
};

describe('workflow history', () => {
  it('History lists versions with who, how and summary, and marks the current one', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    expect(await within(main()).findByText(/Last changed by Jordan Lee/)).toBeInTheDocument();
    const { u, table } = await openHistory();
    const current = rowOf(table, 3);
    expect(within(current).getByText('current')).toBeInTheDocument();
    expect(within(current).getByText('Jordan Lee')).toBeInTheDocument();
    expect(within(current).getByText('Edited')).toBeInTheDocument();
    expect(within(current).getByText("Changed Get pet's URL")).toBeInTheDocument();
    expect(within(rowOf(table, 2)).getByText('Restored')).toBeInTheDocument();
    const first = rowOf(table, 1);
    expect(within(first).getByText('Before history was kept')).toBeInTheDocument();
    // No author and no time for a version from before history was kept.
    expect(within(first).getAllByText('—')).toHaveLength(2);

    await u.click(within(rowOf(table, 2)).getByRole('button', { name: 'Version 2' }));
    expect(
      await within(main()).findByRole('heading', { name: 'Version 2 ↔ current' }),
    ).toBeInTheDocument();
    const diff = await within(main()).findByRole('region', { name: 'Read-only comparison' });
    expect(within(diff).getByLabelText('Version 2')).toHaveTextContent('"url": "/pet/{{id}}"');
    expect(within(diff).getByLabelText('Current (version 3)')).toHaveTextContent(
      '"url": "/pet/{{petId}}"',
    );
  });

  it('a save shows its new version in History', async () => {
    let saved = false;
    const SAVED = {
      ...WORKFLOW,
      name: 'Mine',
      version: 4,
      lastChange: change('Olive Owner', 'edited', 'Renamed the workflow'),
    };
    server({
      'PATCH /api/workflows/w1': () => {
        saved = true;
        return { body: SAVED };
      },
      'GET /api/workflows/w1/versions': () => ({
        body: saved
          ? {
              versions: [
                { version: 4, current: true, change: SAVED.lastChange },
                ...VERSIONS.versions,
              ],
            }
          : VERSIONS,
      }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const { u } = await openHistory();
    await u.click(within(main()).getByRole('tab', { name: 'Settings' }));
    const name = within(main()).getByLabelText('Name');
    await u.clear(name);
    await u.type(name, 'Mine');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(main()).getByRole('button', { name: 'Save' })).toBeDisabled(),
    );
    const { table } = await openHistory();
    expect(await within(table).findByRole('button', { name: 'Version 4' })).toBeInTheDocument();
  });

  it('restoring asks first, then reloads the editor', async () => {
    const api = server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, table } = await openHistory();
    await u.click(within(rowOf(table, 2)).getByRole('button', { name: 'Version 2' }));
    await u.click(await within(main()).findByRole('button', { name: 'Restore this version' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Restore version 2?' });
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Restore version 2' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/versions/2/restore'))?.body).toEqual({
        expectedUpdatedAt: T2,
      }),
    );
    expect(await within(main()).findByRole('status')).toHaveTextContent(
      'Restored version 2 as version 4. The editor shows it now.',
    );
    await u.click(within(main()).getByRole('tab', { name: 'Steps' }));
    expect(await within(main()).findByRole('button', { name: 'Old step' })).toBeInTheDocument();
    expect(within(main()).getByRole('heading', { level: 1 })).toHaveTextContent(
      'Pet checkout (old)',
    );
    expect(within(main()).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('a restore notice about a deleted environment is shown', async () => {
    server({
      'POST /api/workflows/w1/versions/2/restore': () => ({
        body: {
          workflow: RESTORED,
          notice: 'Its environment was deleted, so it now runs on the one selected in the header.',
        },
      }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const { u, table } = await openHistory();
    await u.click(within(rowOf(table, 2)).getByRole('button', { name: 'Version 2' }));
    await u.click(await within(main()).findByRole('button', { name: 'Restore this version' }));
    const dialog = await screen.findByRole('alertdialog');
    await u.click(within(dialog).getByRole('button', { name: 'Restore version 2' }));
    expect(await within(main()).findByRole('status')).toHaveTextContent(
      'Its environment was deleted, so it now runs on the one selected in the header.',
    );
  });

  it('Restore is disabled for the current version and for a viewer', async () => {
    server();
    await renderApp('/tests/w1?kind=workflow');
    const { u, table } = await openHistory();
    await u.click(within(rowOf(table, 3)).getByRole('button', { name: 'Version 3' }));
    const restore = await within(main()).findByRole('button', { name: 'Restore this version' });
    expect(restore).toHaveAttribute('aria-disabled', 'true');
    expect(within(main()).getByText(/This is the current version/)).toBeInTheDocument();
    await u.click(restore);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a viewer cannot restore', async () => {
    server({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/tests/w1?kind=workflow');
    const { u, table } = await openHistory();
    await u.click(within(rowOf(table, 2)).getByRole('button', { name: 'Version 2' }));
    expect(
      await within(main()).findByRole('button', { name: 'Restore this version' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('changed elsewhere', () => {
  const LATEST = {
    ...WORKFLOW,
    name: 'Pet checkout (theirs)',
    version: 5,
    lastChange: change('Sam Patel', 'edited', 'Renamed the workflow', '2026-12-30T10:21:00.000Z'),
    updatedAt: '2026-12-30T10:21:00.000Z',
  };
  const stale = () => {
    let fresh = false;
    return server({
      'GET /api/workflows/w1': () => ({ body: fresh ? LATEST : WORKFLOW }),
      'PATCH /api/workflows/w1': (call) => {
        const body = call.body as { expectedUpdatedAt?: string };
        if (body.expectedUpdatedAt) {
          fresh = true;
          return {
            status: 412,
            body: {
              error: {
                code: 'PRECONDITION_FAILED',
                message: 'Someone else saved this workflow after you opened it.',
              },
            },
          };
        }
        return { body: { ...LATEST, ...(call.body as object), version: 6 } };
      },
    });
  };
  const editName = async (u: ReturnType<typeof userEvent.setup>) => {
    await u.click(await within(main()).findByRole('tab', { name: 'Settings' }));
    const name = within(main()).getByLabelText('Name');
    await u.clear(name);
    await u.type(name, 'Mine');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    return screen.findByRole('alertdialog', { name: 'Changed elsewhere' });
  };

  it('a save refused as stale opens Changed elsewhere, and Overwrite saves anyway', async () => {
    const api = stale();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    const dialog = await editName(u);
    expect(dialog).toHaveTextContent(/Sam Patel saved version 5 at /);
    expect(dialog).toHaveTextContent('You were editing version 3.');
    await u.click(within(dialog).getByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    const last = api.calls.findLast((c) => c.method === 'PATCH')?.body as Record<string, unknown>;
    expect(last).toMatchObject({ name: 'Mine' });
    expect(last).not.toHaveProperty('expectedUpdatedAt');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(within(main()).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('Reload discards my edits', async () => {
    const api = stale();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    const dialog = await editName(u);
    await u.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(within(main()).getByLabelText('Name')).toHaveValue('Pet checkout (theirs)');
    expect(within(main()).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('Cancel keeps my edits', async () => {
    stale();
    await renderApp('/tests/w1?kind=workflow');
    const u = userEvent.setup();
    const dialog = await editName(u);
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(within(main()).getByLabelText('Name')).toHaveValue('Mine');
    expect(within(main()).getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});
