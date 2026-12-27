import { PRODUCTION_CONFIRM, StartedRun, type StartRunRequest } from '@runvey/contracts';
import { api, isApiError } from '@/api/client.ts';

export type RunTarget = StartRunRequest['target'];

export type StartRunOptions = {
  workspaceId: string | null;
  // The environment the person expects it to run on; a protected one is confirmed before sending.
  // Omitted: the server picks (the test's own, then the selected one).
  environment?: { id: string; protected: boolean } | null;
  // With no explicit environment: the one the server is expected to pick (the test's own, else
  // the selected one) is protected, so ask before sending rather than after a refusal.
  likelyProtected?: boolean;
  // Asks the person; resolves true to go ahead. Used for production.
  confirm: () => Promise<boolean>;
  variables?: Record<string, string>;
};

// Starts a run and returns its id, or null when the person declined to run on production.
// The server has the last word on which environment is used: when it answers that the run needs a
// production confirmation (a test's own environment can be protected), the person is asked then.
export async function startRun(target: RunTarget, opts: StartRunOptions): Promise<string | null> {
  const send = async (confirmProduction: boolean) => {
    const body: StartRunRequest = {
      target,
      ...(opts.environment !== undefined ? { environmentId: opts.environment?.id ?? null } : {}),
      ...(opts.variables ? { variables: opts.variables } : {}),
      ...(confirmProduction ? { confirmProduction: true } : {}),
    };
    const started = await api('POST', '/runs', {
      schema: StartedRun,
      body,
      workspaceId: opts.workspaceId,
    });
    return started.runId;
  };

  if (opts.environment?.protected || (opts.environment === undefined && opts.likelyProtected))
    return (await opts.confirm()) ? send(true) : null;
  try {
    return await send(false);
  } catch (err) {
    if (!isProductionConfirm(err)) throw err;
    return (await opts.confirm()) ? send(true) : null;
  }
}

export const isProductionConfirm = (err: unknown): boolean =>
  isApiError(err) && err.code === 'CONFLICT' && err.message === PRODUCTION_CONFIRM;
