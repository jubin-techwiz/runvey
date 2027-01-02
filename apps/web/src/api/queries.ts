import {
  AiProviderList,
  AiStatus,
  AiUsageSummary,
  AlertChannelList,
  ApiDefinition,
  ApiList,
  type ApiQuery,
  ApiTokenList,
  AuthState,
  EnvironmentCheck,
  EnvironmentList,
  HomeSummary,
  MemberCandidateList,
  MemberList,
  Run,
  RunList,
  type RunListQuery,
  Schedule,
  ScheduleList,
  SelectedEnvironment,
  SessionList,
  SourceList,
  Suite,
  TagList,
  TestCase,
  type TestKind,
  TestList,
  type TestListQuery,
  Workflow,
  WorkflowVersion,
  WorkflowVersions,
  WorkspaceAiSettings,
  WorkspaceList,
} from '@runvey/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { z } from 'zod';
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

// What an environment (null: none) lacks for a test. version (the test's updatedAt) refetches after
// a save, since the server checks the saved test.
export const environmentCheckQuery = (
  workspaceId: string | null,
  environmentId: string | null,
  target: { kind: TestKind; id: string },
  version = '',
) =>
  queryOptions({
    queryKey: ['environment-check', workspaceId, environmentId, target.kind, target.id, version],
    queryFn: ({ signal }) =>
      api('GET', `/environments/${encodeURIComponent(environmentId ?? 'none')}/check`, {
        schema: EnvironmentCheck,
        query: { kind: target.kind, id: target.id },
        workspaceId,
        signal,
      }),
    enabled: workspaceId !== null && target.id !== '',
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

export type TestFilters = Partial<
  Pick<TestListQuery, 'kind' | 'q' | 'apiId' | 'page' | 'pageSize'>
>;

export const testsQuery = (workspaceId: string | null, filters: TestFilters = {}) =>
  queryOptions({
    queryKey: ['tests', workspaceId, filters],
    queryFn: ({ signal }) =>
      api('GET', '/tests', { schema: TestList, query: filters, workspaceId, signal }),
  });

// Each kind lives at its own path; the Tests page joins them in one list.
export const TEST_PATHS = {
  'test-case': 'test-cases',
  workflow: 'workflows',
  suite: 'suites',
} as const;
const TEST_SCHEMAS = { 'test-case': TestCase, workflow: Workflow, suite: Suite } as const;

type TestOf = { 'test-case': TestCase; workflow: Workflow; suite: Suite };

export const testQuery = <K extends TestKind>(workspaceId: string | null, kind: K, id: string) =>
  queryOptions<TestOf[K]>({
    queryKey: ['test', workspaceId, kind, id],
    queryFn: ({ signal }) =>
      api('GET', `/${TEST_PATHS[kind]}/${encodeURIComponent(id)}`, {
        schema: TEST_SCHEMAS[kind] as unknown as z.ZodType<TestOf[K]>,
        workspaceId,
        signal,
      }),
  });

// As sent: status is a comma-separated list ("failed,error").
export type RunFilters = Partial<
  Omit<z.input<typeof RunListQuery>, 'page' | 'pageSize'> & { page: number; pageSize: number }
>;

export const runsQuery = (workspaceId: string | null, filters: RunFilters = {}) =>
  queryOptions({
    queryKey: ['runs', workspaceId, filters],
    queryFn: ({ signal }) =>
      api('GET', '/runs', { schema: RunList, query: filters, workspaceId, signal }),
  });

export const runQuery = (workspaceId: string | null, id: string) =>
  queryOptions({
    queryKey: ['run', workspaceId, id],
    queryFn: ({ signal }) =>
      api('GET', `/runs/${encodeURIComponent(id)}`, { schema: Run, workspaceId, signal }),
  });

export const schedulesQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['schedules', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/schedules', { schema: ScheduleList, workspaceId, signal }),
  });

export const scheduleQuery = (workspaceId: string | null, id: string) =>
  queryOptions({
    queryKey: ['schedule', workspaceId, id],
    queryFn: ({ signal }) =>
      api('GET', `/schedules/${encodeURIComponent(id)}`, { schema: Schedule, workspaceId, signal }),
  });

export const alertChannelsQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['alert-channels', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/alert-channels', { schema: AlertChannelList, workspaceId, signal }),
  });

export const apiTokensQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['api-tokens', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/api-tokens', { schema: ApiTokenList, workspaceId, signal }),
  });

// AI: the instance's providers (instance admins), and the workspace's status, switch and usage.
export const aiProvidersQuery = queryOptions({
  queryKey: ['ai', 'providers'],
  queryFn: ({ signal }) =>
    api('GET', '/instance/ai/providers', { schema: AiProviderList, workspaceId: null, signal }),
});

export const aiStatusQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['ai', 'status', workspaceId],
    queryFn: ({ signal }) => api('GET', '/ai/status', { schema: AiStatus, workspaceId, signal }),
    enabled: workspaceId !== null,
  });

export const aiSettingsQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['ai', 'settings', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/ai/settings', { schema: WorkspaceAiSettings, workspaceId, signal }),
    enabled: workspaceId !== null,
  });

export const aiUsageQuery = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ['ai', 'usage', workspaceId],
    queryFn: ({ signal }) =>
      api('GET', '/ai/usage', { schema: AiUsageSummary, workspaceId, signal }),
    enabled: workspaceId !== null,
  });

// tz: minutes east of UTC, so "today" on Home is the browser's day.
export const homeQuery = (workspaceId: string | null, tz: number) =>
  queryOptions({
    queryKey: ['home', workspaceId, tz],
    queryFn: ({ signal }) =>
      api('GET', '/home', { schema: HomeSummary, query: { tz }, workspaceId, signal }),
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

// A workflow's kept versions, newest first, and one version's content.
export const workflowVersionsQuery = (workspaceId: string | null, workflowId: string) =>
  queryOptions({
    queryKey: ['workflow-versions', workspaceId, workflowId],
    queryFn: ({ signal }) =>
      api('GET', `/workflows/${encodeURIComponent(workflowId)}/versions`, {
        schema: WorkflowVersions,
        workspaceId,
        signal,
      }),
  });

export const workflowVersionQuery = (
  workspaceId: string | null,
  workflowId: string,
  version: number,
) =>
  queryOptions({
    queryKey: ['workflow-version', workspaceId, workflowId, version],
    queryFn: ({ signal }) =>
      api('GET', `/workflows/${encodeURIComponent(workflowId)}/versions/${version}`, {
        schema: WorkflowVersion,
        workspaceId,
        signal,
      }),
  });
