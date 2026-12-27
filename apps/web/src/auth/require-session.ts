import type { AuthUser } from '@runvey/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';
import { isApiError, setCurrentWorkspace } from '@/api/client.ts';
import { sessionQuery, workspacesQuery } from '@/api/queries.ts';
import { chooseWorkspace } from './workspace-choice.ts';

// Pages anyone may open; every other page needs a signed-in session.
export const PUBLIC_PATHS = ['/setup', '/login', '/accept-invite'] as const;
export const isPublicPath = (pathname: string) =>
  (PUBLIC_PATHS as readonly string[]).includes(pathname.replace(/\/+$/, '') || '/');

// Only same-site paths, so a crafted ?next= can't send someone to another site.
export function safeNext(next: unknown): string {
  return typeof next === 'string' &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !next.startsWith('/\\')
    ? next
    : '/';
}

type Ctx = { context: { queryClient: QueryClient }; location: { href: string } };

const toLogin = (href: string) => redirect({ to: '/login', search: { next: href } });

// For every signed-in page: sends a fresh instance to setup and a signed-out person to login
// (coming back here afterwards), then picks the workspace to work in.
export async function requireSession({ context, location }: Ctx): Promise<{ user: AuthUser }> {
  const session = await context.queryClient.ensureQueryData(sessionQuery);
  if (session.state === 'setup') throw redirect({ to: '/setup' });
  if (session.state === 'login') throw toLogin(location.href);
  try {
    const { workspaces } = await context.queryClient.ensureQueryData(workspacesQuery);
    setCurrentWorkspace(chooseWorkspace(workspaces));
  } catch (err) {
    if (isApiError(err) && err.status === 401) {
      context.queryClient.clear();
      context.queryClient.setQueryData(sessionQuery.queryKey, { state: 'login' });
      throw toLogin(location.href);
    }
    throw err;
  }
  return { user: session.user };
}

// For the setup and login pages: only shown when they apply.
export async function publicPage(
  page: 'setup' | 'login',
  {
    context,
    search,
  }: { context: { queryClient: QueryClient }; search: { next?: string | undefined } },
): Promise<void> {
  const session = await context.queryClient.ensureQueryData(sessionQuery);
  if (session.state === 'signed-in') throw redirect({ href: safeNext(search.next) });
  if (page === 'login' && session.state === 'setup') throw redirect({ to: '/setup' });
  if (page === 'setup' && session.state === 'login') throw redirect({ to: '/login', search: {} });
}
