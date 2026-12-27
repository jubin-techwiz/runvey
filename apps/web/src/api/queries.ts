import {
  ApiDefinition,
  ApiList,
  type ApiQuery,
  AuthState,
  EnvironmentList,
  MemberCandidateList,
  MemberList,
  SelectedEnvironment,
  SessionList,
  SourceList,
  TagList,
  WorkspaceList,
} from '@runvey/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { api, getCurrentWorkspace, subscribeWorkspace } from './client.ts';

// Query options per resource. Workspace-owned data is keyed by the workspace it belongs to, so
// switching workspace never shows another workspace's cached rows.

export type ApiFilters = Partial<
  Pick<ApiQuery, 'q' | 'tag' | 'sourceId' | 'method' | 'limit' | 'offset'>
>;

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: ({ signal }) => api('GET', '/auth/state', { schema: AuthState, signal }),
  staleTime: Number.POSITIVE_INFINITY,
});

export const workspacesQuery = queryOptions({
  queryKey: ['workspaces'],
  queryFn: ({ signal }) =>
    api('GET', '/workspaces', { schema: WorkspaceList, workspaceId: null, signal }),
});

export const membersQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['members', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', `/workspaces/${workspaceId}/members`, {
        schema: MemberList,
        workspaceId,
        signal,
      }),
    enabled: workspaceId !== null,
  });

export const memberCandidatesQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['member-candidates', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', `/workspaces/${workspaceId}/member-candidates`, {
        schema: MemberCandidateList,
        workspaceId,
        signal,
      }),
    enabled: workspaceId !== null,
  });

export const sessionsQuery = queryOptions({
  queryKey: ['auth-sessions'],
  queryFn: ({ signal }) => api('GET', '/auth/sessions', { schema: SessionList, signal }),
});

export const environmentsQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['environments', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/environments', { schema: EnvironmentList, workspaceId, signal }),
  });

export const selectedEnvironmentQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['preferences', 'environment', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/preferences/environment', { schema: SelectedEnvironment, workspaceId, signal }),
  });

export const sourcesQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['sources', workspaceId],
    queryFn: ({ signal }) => api('GET', '/sources', { schema: SourceList, workspaceId, signal }),
  });

export const apisQuery = (workspaceId: string | null, filters: ApiFilters = {}) =>
  queryOptions({
    queryKey: ['apis', workspaceId, filters],
    queryFn: ({ signal }) =>
      api('GET', '/apis', { schema: ApiList, query: filters, workspaceId, signal }),
  });

export const apiQuery = (workspaceId: string | null, id: string) =>
  queryOptions({
    queryKey: ['api', workspaceId, id],
    queryFn: ({ signal }) =>
      api('GET', `/apis/${encodeURIComponent(id)}`, { schema: ApiDefinition, workspaceId, signal }),
  });

export const apiTagsQuery = (workspaceId: string | null, sourceId?: string) =>
  queryOptions({
    queryKey: ['api-tags', workspaceId, sourceId ?? null],
    queryFn: ({ signal }) =>
      api('GET', '/apis/tags', { schema: TagList, query: { sourceId }, workspaceId, signal }),
  });

// The workspace the app is working in (null until the shell has chosen one).
export function useCurrentWorkspaceId(): string | null {
  return useSyncExternalStore(subscribeWorkspace, getCurrentWorkspace, getCurrentWorkspace);
}

export const useSession = () => useQuery(sessionQuery);

// The signed-in person; only for pages behind the session guard.
export function useSignedInUser() {
  const { data } = useSession();
  return data?.state === 'signed-in' ? data.user : null;
}

// The workspace the app is working in, from the cached list.
export function useCurrentWorkspace() {
  const id = useCurrentWorkspaceId();
  const { data } = useWorkspaces();
  return data?.workspaces.find((w) => w.id === id) ?? null;
}
export const useWorkspaces = () => useQuery(workspacesQuery);
export const useEnvironments = () => useQuery(environmentsQuery(useCurrentWorkspaceId()));
export const useSelectedEnvironment = () =>
  useQuery(selectedEnvironmentQuery(useCurrentWorkspaceId()));
export const useSources = () => useQuery(sourcesQuery(useCurrentWorkspaceId()));
export const useApis = (filters: ApiFilters = {}) =>
  useQuery(apisQuery(useCurrentWorkspaceId(), filters));
export const useApiTags = (sourceId?: string) =>
  useQuery(apiTagsQuery(useCurrentWorkspaceId(), sourceId));
