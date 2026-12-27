import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, SIGNED_IN_USER } from '@/test/fake-api.ts';
import { renderApp } from '@/test/render.tsx';

// A server whose session state changes when you sign in, set up or sign out.
function authServer(
  start: 'setup' | 'login' | 'signed-in',
  extra: Record<string, FakeHandler> = {},
) {
  let state = start;
  const signIn = () => {
    state = 'signed-in';
    return { status: 201, body: { user: SIGNED_IN_USER } };
  };
  return installFakeApi({
    'GET /api/auth/state': () => ({
      body: state === 'signed-in' ? { state, user: SIGNED_IN_USER } : { state },
    }),
    'POST /api/auth/login': () => ({ ...signIn(), status: 200 }),
    'POST /api/auth/setup': signIn,
    'POST /api/invitations/accept': signIn,
    'POST /api/auth/logout': () => {
      state = 'login';
      return { body: { ok: true } };
    },
    ...extra,
  });
}

const user = () => userEvent.setup();

describe('sign in', () => {
  it('login success goes to next', async () => {
    const api = authServer('login');
    const { router } = await renderApp('/login?next=%2Fruns');
    expect(await screen.findByRole('heading', { name: 'Sign in to Runvey' })).toBeInTheDocument();
    const u = user();
    await u.type(screen.getByLabelText('Username or email'), 'olive');
    await u.type(screen.getByLabelText('Password'), 'correct horse battery');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs'));
    expect(api.calls.find((c) => c.path === '/api/auth/login')?.body).toEqual({
      login: 'olive',
      password: 'correct horse battery',
    });
  });

  it('login error is announced', async () => {
    authServer('login', {
      'POST /api/auth/login': () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Wrong username or password.' } },
      }),
    });
    await renderApp('/login');
    const u = user();
    await u.type(await screen.findByLabelText('Username or email'), 'olive');
    await u.type(screen.getByLabelText('Password'), 'not the password');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('empty fields say what is missing', async () => {
    const api = authServer('login');
    await renderApp('/login');
    await user().click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your username or email')).toBeInTheDocument();
    expect(screen.getByLabelText('Username or email')).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls.some((c) => c.path === '/api/auth/login')).toBe(false);
  });
});

describe('first-run setup', () => {
  it('setup creates owner and signs in', async () => {
    const api = authServer('setup');
    const { router } = await renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Set up Runvey' })).toBeInTheDocument();
    expect(
      screen.getByText('Enter the setup code from the server log, then create the owner account.'),
    ).toBeInTheDocument();
    const u = user();
    await u.type(screen.getByLabelText('Setup code'), 'ABCD-EFGH-JKMN-PQRS');
    await u.type(screen.getByLabelText('Username'), 'olive');
    await u.type(screen.getByLabelText('Display name'), 'Olive Owner');
    await u.type(screen.getByLabelText('Password'), 'a sturdy long passphrase');
    await u.click(screen.getByRole('button', { name: 'Create owner account' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.path === '/api/auth/setup')?.body).toEqual({
      setupCode: 'ABCD-EFGH-JKMN-PQRS',
      username: 'olive',
      displayName: 'Olive Owner',
      password: 'a sturdy long passphrase',
    });
  });

  it('password rules show inline', async () => {
    const api = authServer('setup');
    await renderApp('/setup');
    const u = user();
    await u.type(await screen.findByLabelText('Username'), 'olive');
    const password = screen.getByLabelText('Password');
    await u.type(password, 'short');
    await u.tab();
    expect(await screen.findByText('Use at least 12 characters.')).toBeInTheDocument();
    expect(password).toHaveAttribute('aria-invalid', 'true');
    await u.clear(password);
    await u.type(password, 'olive-is-my-password');
    await u.tab();
    expect(
      await screen.findByText("Don't include your username in your password."),
    ).toBeInTheDocument();
    await u.clear(password);
    await u.type(password, 'aaaaaaaaaaaaaa');
    await u.tab();
    expect(await screen.findByText("Don't repeat a single character.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Create owner account' }));
    expect(api.calls.some((c) => c.path === '/api/auth/setup')).toBe(false);
  });

  it('a wrong setup code is announced', async () => {
    authServer('setup', {
      'POST /api/auth/setup': () => ({
        status: 403,
        body: { error: { code: 'FORBIDDEN', message: "That setup code isn't right." } },
      }),
    });
    await renderApp('/setup');
    const u = user();
    await u.type(await screen.findByLabelText('Setup code'), 'WRONG');
    await u.type(screen.getByLabelText('Username'), 'olive');
    await u.type(screen.getByLabelText('Display name'), 'Olive');
    await u.type(screen.getByLabelText('Password'), 'a sturdy long passphrase');
    await u.click(screen.getByRole('button', { name: 'Create owner account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That setup code isn't right.");
  });
});

describe('invitations', () => {
  it('joins with the token from the link', async () => {
    const api = authServer('login', {
      'POST /api/invitations/preview': () => ({
        body: {
          email: null,
          workspaceName: 'Payments',
          role: 'editor',
          expiresAt: '2027-01-03T00:00:00.000Z',
        },
      }),
    });
    const { router } = await renderApp('/accept-invite#token=tok123');
    expect(await screen.findByRole('heading', { name: 'Join Runvey' })).toBeInTheDocument();
    expect(await screen.findByText(/Payments/)).toBeInTheDocument();
    const u = user();
    await u.type(screen.getByLabelText('Username'), 'pat');
    await u.type(screen.getByLabelText('Display name'), 'Pat');
    await u.type(screen.getByLabelText('Password'), 'a sturdy long passphrase');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(api.calls.find((c) => c.path === '/api/invitations/preview')?.body).toEqual({
      token: 'tok123',
    });
    expect(api.calls.find((c) => c.path === '/api/invitations/accept')?.body).toEqual({
      token: 'tok123',
      username: 'pat',
      displayName: 'Pat',
      password: 'a sturdy long passphrase',
    });
  });

  it('an expired invitation says so', async () => {
    authServer('login', {
      'POST /api/invitations/preview': () => ({
        status: 410,
        body: {
          error: {
            code: 'GONE',
            message: 'This invitation has expired. Ask a Runvey admin for a new link.',
          },
        },
      }),
    });
    await renderApp('/accept-invite#token=old');
    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation has expired.');
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
  });
});

describe('sign out', () => {
  it('sign out returns to login', async () => {
    const api = authServer('signed-in');
    const { router } = await renderApp('/runs');
    const u = user();
    await u.click(await screen.findByRole('button', { name: 'Account and theme' }));
    expect(screen.getByText('Olive Owner')).toBeInTheDocument();
    await u.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/auth/logout')).toBe(true);
    expect(await screen.findByRole('heading', { name: 'Sign in to Runvey' })).toBeInTheDocument();
  });
});
