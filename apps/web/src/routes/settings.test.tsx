import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_VERSION } from '@/lib/about.ts';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import {
  EDITOR_MEMBER,
  OWNER_MEMBER,
  preferTeamWorkspace,
  TEAM_WORKSPACE,
} from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const notice = () =>
  within(screen.getByRole('region', { name: 'Notifications' })).findByRole('status');
const error = (status: number, message: string) => ({
  status,
  body: { error: { code: status === 409 ? 'CONFLICT' : 'VALIDATION_FAILED', message } },
});

// A team workspace with an owner (you) and an editor, whose member list follows changes.
function teamServer(extra: Record<string, FakeHandler> = {}) {
  preferTeamWorkspace();
  let members: { userId: string; role: string }[] = [{ ...OWNER_MEMBER }, { ...EDITOR_MEMBER }];
  const all = () => ({ body: { members } });
  return installFakeApi({
    'GET /api/workspaces': () => ({ body: { workspaces: [PERSONAL_WORKSPACE, TEAM_WORKSPACE] } }),
    'GET /api/workspaces/w-team/members': all,
    'PATCH /api/workspaces/w-team/members/u2': ({ body }) => {
      members = members.map((m) =>
        m.userId === 'u2' ? { ...m, role: (body as { role: string }).role } : m,
      );
      return all();
    },
    'DELETE /api/workspaces/w-team/members/u2': () => {
      members = members.filter((m) => m.userId !== 'u2');
      return { body: { ok: true } };
    },
    ...extra,
  });
}

describe('settings', () => {
  it('opens on profile with the section nav', async () => {
    const { router } = await renderApp('/settings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/profile'));
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    for (const name of ['Back to app', 'Profile', 'General', 'Members', 'Environments', 'About']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('about keeps the M0 copy', async () => {
    await renderApp('/settings/about');
    expect(within(main()).getByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
    // The version comes from package.json, which each release bumps; the copy around it is fixed.
    expect(
      within(main()).getByText(
        `Runvey ${APP_VERSION}. From Foundry App Studio. Licensed under AGPL-3.0.`,
      ),
    ).toBeInTheDocument();
  });
});

describe('members', () => {
  it('lists members with their roles', async () => {
    teamServer();
    await renderApp('/settings/members');
    const table = await within(main()).findByRole('table', { name: 'Members of QA team' });
    expect(within(table).getByText('Pat Lee')).toBeInTheDocument();
    expect(within(table).getByRole('combobox', { name: 'Role for Pat Lee' })).toHaveValue('editor');
  });

  it('changes a role', async () => {
    const api = teamServer();
    await renderApp('/settings/members');
    const role = await screen.findByRole('combobox', { name: 'Role for Pat Lee' });
    await userEvent.setup().selectOptions(role, 'viewer');
    await waitFor(() => expect(role).toHaveValue('viewer'));
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ role: 'viewer' });
  });

  it('removes a member after a confirmation that names them', async () => {
    const api = teamServer();
    await renderApp('/settings/members');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Remove Pat Lee' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Pat Lee from QA team?' });
    await u.click(within(dialog).getByRole('button', { name: 'Remove member' }));
    await waitFor(() => expect(screen.queryByText('Pat Lee')).not.toBeInTheDocument());
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true);
  });

  it('shows the last-owner error', async () => {
    teamServer({
      'PATCH /api/workspaces/w-team/members/u1': () =>
        error(409, 'A workspace needs at least one owner.'),
    });
    await renderApp('/settings/members');
    const role = await screen.findByRole('combobox', { name: 'Role for Olive Owner' });
    await userEvent.setup().selectOptions(role, 'admin');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A workspace needs at least one owner.',
    );
    expect(role).toHaveValue('owner');
  });

  it('invite copies a link', async () => {
    const api = teamServer({
      'POST /api/workspaces/w-team/invitations': () => ({
        status: 201,
        body: {
          link: 'http://localhost:3000/accept-invite#token=abc',
          expiresAt: '2027-01-03T00:00:00.000Z',
        },
      }),
    });
    await renderApp('/settings/members');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite to QA team' });
    await u.selectOptions(within(dialog).getByLabelText('Role'), 'viewer');
    await u.click(within(dialog).getByRole('button', { name: 'Create invitation link' }));
    expect(await notice()).toHaveTextContent('Invitation link copied');
    expect(await navigator.clipboard.readText()).toBe(
      'http://localhost:3000/accept-invite#token=abc',
    );
    expect(within(dialog).getByLabelText('Invitation link')).toHaveValue(
      'http://localhost:3000/accept-invite#token=abc',
    );
    expect(api.calls.find((c) => c.path.endsWith('/invitations'))?.body).toEqual({
      role: 'viewer',
    });
  });

  it('adds an existing account as a member', async () => {
    let added = false;
    const api = teamServer({
      'GET /api/workspaces/w-team/member-candidates': () => ({
        body: { candidates: [{ id: 'u3', username: 'sam', displayName: 'Sam Rivera' }] },
      }),
      'POST /api/workspaces/w-team/members': () => {
        added = true;
        return {
          status: 201,
          body: {
            members: [
              OWNER_MEMBER,
              EDITOR_MEMBER,
              {
                ...EDITOR_MEMBER,
                userId: 'u3',
                username: 'sam',
                displayName: 'Sam Rivera',
                role: 'viewer',
              },
            ],
          },
        };
      },
    });
    await renderApp('/settings/members');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Add member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a member to QA team' });
    await u.selectOptions(await within(dialog).findByLabelText('Person'), 'u3');
    await u.selectOptions(within(dialog).getByLabelText('Role'), 'viewer');
    await u.click(within(dialog).getByRole('button', { name: 'Add member' }));
    expect(await within(main()).findByText('Sam Rivera')).toBeInTheDocument();
    expect(added).toBe(true);
    expect(api.calls.find((c) => c.method === 'POST' && c.path.endsWith('/members'))?.body).toEqual(
      { userId: 'u3', role: 'viewer' },
    );
  });

  it('a personal workspace has no members to manage', async () => {
    await renderApp('/settings/members');
    expect(
      await within(main()).findByText(
        'A personal workspace is only yours. Create a team workspace to work with others.',
      ),
    ).toBeInTheDocument();
  });
});

describe('workspace', () => {
  it('renames the workspace', async () => {
    const api = teamServer({
      'PATCH /api/workspaces/w-team': () => ({ body: { ...TEAM_WORKSPACE, name: 'QA' } }),
    });
    await renderApp('/settings/workspace');
    const u = userEvent.setup();
    const name = await within(main()).findByLabelText('Name');
    expect(name).toHaveValue('QA team');
    await u.clear(name);
    await u.type(name, 'QA');
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await notice()).toHaveTextContent('Workspace saved');
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      name: 'QA',
      description: null,
    });
  });
});

describe('profile', () => {
  const sessions = [
    {
      id: 's1',
      createdAt: '2026-12-27T00:00:00.000Z',
      lastSeenAt: '2026-12-27T10:00:00.000Z',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Macintosh) Firefox/140.0',
      current: true,
    },
    {
      id: 's2',
      createdAt: '2026-12-26T00:00:00.000Z',
      lastSeenAt: '2026-12-26T10:00:00.000Z',
      ip: '10.0.0.7',
      userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1',
      current: false,
    },
  ];

  it('changes the password', async () => {
    const api = installFakeApi({
      'GET /api/auth/sessions': () => ({ body: { sessions } }),
      'POST /api/auth/password': () => ({ body: { ok: true } }),
    });
    await renderApp('/settings/profile');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Current password'), 'old password here');
    await u.type(screen.getByLabelText('New password'), 'a sturdy long passphrase');
    await u.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await notice()).toHaveTextContent(
      'Password changed. Your other sessions were signed out.',
    );
    expect(api.calls.find((c) => c.path === '/api/auth/password')?.body).toEqual({
      current: 'old password here',
      next: 'a sturdy long passphrase',
    });
    expect(screen.getByLabelText('Current password')).toHaveValue('');
  });

  it('a wrong current password is announced', async () => {
    installFakeApi({
      'GET /api/auth/sessions': () => ({ body: { sessions } }),
      'POST /api/auth/password': () => error(400, 'Your current password is wrong.'),
    });
    await renderApp('/settings/profile');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Current password'), 'nope nope nope');
    await u.type(screen.getByLabelText('New password'), 'a sturdy long passphrase');
    await u.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your current password is wrong.');
  });

  it('signs out other sessions', async () => {
    let list = sessions;
    const api = installFakeApi({
      'GET /api/auth/sessions': () => ({ body: { sessions: list } }),
      'DELETE /api/auth/sessions/s2': () => {
        list = sessions.filter((s) => s.current);
        return { body: { ok: true } };
      },
    });
    await renderApp('/settings/profile');
    const table = await screen.findByRole('table', { name: 'Signed-in sessions' });
    expect(within(table).getByText('This browser')).toBeInTheDocument();
    expect(within(table).getByText(/Safari on iPhone/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out other sessions' }));
    await waitFor(() => expect(screen.queryByText(/Safari on iPhone/)).not.toBeInTheDocument());
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/auth/sessions/s2')).toBe(
      true,
    );
    expect(api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/auth/sessions/s1')).toBe(
      false,
    );
  });
});
