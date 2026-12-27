import { type AuthUser, OkResponse } from '@runvey/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type AnyRouter, useRouter } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { api, setCurrentWorkspace, setUnauthenticatedHandler } from '@/api/client.ts';
import { sessionQuery } from '@/api/queries.ts';
import { isPublicPath } from './require-session.ts';

// Ends the session in the browser: forgets every cached answer (they belong to the person who
// was signed in) and goes to login, coming back to this page afterwards.
export function endSession(queryClient: QueryClient, router: AnyRouter): void {
  queryClient.clear();
  queryClient.setQueryData(sessionQuery.queryKey, { state: 'login' });
  setCurrentWorkspace(null);
  const { pathname, href } = router.state.location;
  if (!isPublicPath(pathname)) void router.navigate({ to: '/login', search: { next: href } });
}

// Any 401, from any query or mutation, ends the session the same way.
export function SessionWatcher({ children }: { children?: ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    setUnauthenticatedHandler(() => endSession(queryClient, router));
    return () => setUnauthenticatedHandler(undefined);
  }, [queryClient, router]);
  return children ?? null;
}

// After sign-in, setup or accepting an invitation: the server set the session cookie, so the
// cached session becomes this person and every other cached answer is dropped.
export function startSession(queryClient: QueryClient, user: AuthUser): void {
  queryClient.clear();
  queryClient.setQueryData(sessionQuery.queryKey, { state: 'signed-in', user });
}

// Signing out on purpose goes to login without a way back to this page.
export async function signOut(queryClient: QueryClient, router: AnyRouter): Promise<void> {
  try {
    await api('POST', '/auth/logout', { schema: OkResponse });
  } finally {
    queryClient.clear();
    queryClient.setQueryData(sessionQuery.queryKey, { state: 'login' });
    setCurrentWorkspace(null);
    await router.navigate({ to: '/login', search: {} });
  }
}
