import type { APIRequestContext } from '@playwright/test';

const WORKSPACE_HEADER = 'x-runvey-workspace';

// Calls the Runvey API as the signed-in owner, in the journeys' QA workspace, for setup the
// page steps don't cover.
export async function qaApi(request: APIRequestContext) {
  const workspaces = (await (await request.get('/api/workspaces')).json()) as {
    workspaces: Array<{ id: string; name: string }>;
  };
  const qa = workspaces.workspaces.find((w) => w.name === 'QA');
  if (!qa) throw new Error('The M1 journey should have left a workspace named QA.');
  const headers = { [WORKSPACE_HEADER]: qa.id };
  const call = async <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    data?: unknown,
  ) => {
    const res = await request.fetch(`/api${path}`, {
      method,
      headers,
      ...(data === undefined ? {} : { data }),
    });
    if (!res.ok())
      throw new Error(`${method} ${path} answered ${res.status()}: ${await res.text()}`);
    return (await res.json()) as T;
  };
  return { workspaceId: qa.id, call };
}
