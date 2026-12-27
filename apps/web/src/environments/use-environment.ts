import { SelectedEnvironment } from '@runvey/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client.ts';
import {
  selectedEnvironmentQuery,
  useCurrentWorkspaceId,
  useEnvironments,
  useSelectedEnvironment,
} from '@/api/queries.ts';

// The environment you work against in this workspace (null: none, or it was deleted).
export function useCurrentEnvironment() {
  const environments = useEnvironments();
  const selected = useSelectedEnvironment();
  const id = selected.data?.environmentId ?? null;
  return environments.data?.environments.find((e) => e.id === id) ?? null;
}

// Remembers the choice on the server, per person and workspace; the switcher updates at once.
export function useSelectEnvironment() {
  const queryClient = useQueryClient();
  const workspaceId = useCurrentWorkspaceId();
  const key = selectedEnvironmentQuery(workspaceId).queryKey;
  return useMutation({
    mutationFn: (environmentId: string | null) =>
      api('PUT', '/preferences/environment', {
        body: { environmentId },
        schema: SelectedEnvironment,
        workspaceId,
      }),
    onMutate: async (environmentId) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData(key);
      queryClient.setQueryData(key, { environmentId });
      return { before };
    },
    onError: (_err, _id, context) => {
      if (context?.before) queryClient.setQueryData(key, context.before);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
