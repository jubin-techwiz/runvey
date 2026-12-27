import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi, PERSONAL_WORKSPACE, SIGNED_IN_USER } from '@/test/fake-api.ts';
import { TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const twoWorkspaces = () => ({ body: { workspaces: [PERSONAL_WORKSPACE, TEAM_WORKSPACE] } });
// The app's top bar is the first banner; page headers come after it.
const topBar = () => screen.getAllByRole('banner')[0] as HTMLElement;

describe('workspace switcher', () => {
  it('lists my workspaces and Create workspace', async () => {
    installFakeApi({ 'GET /api/workspaces': twoWorkspaces });
    await renderApp('/');
    await userEvent
      .setup()
      .click(await within(topBar()).findByRole('button', { name: 'Workspace: Personal' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitemradio', { name: /Personal/ })).toBeChecked();
    expect(within(menu).getByRole('menuitemradio', { name: /QA team/ })).not.toBeChecked();
    expect(within(menu).getByRole('menuitem', { name: 'Create workspace' })).toBeInTheDocument();
  });

  it('switching updates the header and refetches data', async () => {
    const api = installFakeApi({
      'GET /api/workspaces': twoWorkspaces,
      'GET /api/workspaces/w-team/members': () => ({ body: { members: [] } }),
    });
    await renderApp('/settings/members');
    expect(await screen.findByText(/A personal workspace is only yours/)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(await within(topBar()).findByRole('button', { name: 'Workspace: Personal' }));
    await u.click(await screen.findByRole('menuitemradio', { name: /QA team/ }));
    expect(
      await within(topBar()).findByRole('button', { name: 'Workspace: QA team' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Members of QA team' })).toBeInTheDocument();
    expect(
      api.calls
        .find((c) => c.path === '/api/workspaces/w-team/members')
        ?.headers.get('x-runvey-workspace'),
    ).toBe('w-team');
    expect(localStorage.getItem('runvey.workspace')).toBe('w-team');
  });

  it('members cannot create workspaces', async () => {
    installFakeApi({
      'GET /api/auth/state': () => ({
        body: { state: 'signed-in', user: { ...SIGNED_IN_USER, instanceRole: 'member' } },
      }),
    });
    await renderApp('/');
    await userEvent
      .setup()
      .click(await within(topBar()).findByRole('button', { name: 'Workspace: Personal' }));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: 'Create workspace' })).not.toBeInTheDocument();
  });
});

describe('create workspace', () => {
  it('creates and switches to it', async () => {
    let workspaces: unknown[] = [PERSONAL_WORKSPACE];
    const api = installFakeApi({
      'GET /api/workspaces': () => ({ body: { workspaces } }),
      'POST /api/workspaces': () => {
        workspaces = [PERSONAL_WORKSPACE, TEAM_WORKSPACE];
        return { status: 201, body: TEAM_WORKSPACE };
      },
    });
    await renderApp('/');
    const u = userEvent.setup();
    await u.click(await within(topBar()).findByRole('button', { name: 'Workspace: Personal' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Create workspace' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' });
    await u.click(within(dialog).getByRole('button', { name: 'Create workspace' }));
    expect(await within(dialog).findByText('Give the workspace a name.')).toBeInTheDocument();
    await u.type(within(dialog).getByLabelText('Name'), 'QA team');
    await u.click(within(dialog).getByRole('button', { name: 'Create workspace' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(
      api.calls.find((c) => c.method === 'POST' && c.path === '/api/workspaces')?.body,
    ).toEqual({ name: 'QA team' });
    expect(
      await within(topBar()).findByRole('button', { name: 'Workspace: QA team' }),
    ).toBeInTheDocument();
  });
});
