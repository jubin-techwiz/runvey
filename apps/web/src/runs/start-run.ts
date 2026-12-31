import {
  PRODUCTION_CONFIRM,
  type ResumeRunRequest,
  StartedRun,
  type StartRunRequest,
} from '@runvey/contracts';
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

  return withProductionConfirm(
    send,
    Boolean(
      opts.environment?.protected || (opts.environment === undefined && opts.likelyProtected),
    ),
    opts.confirm,
  );
}

// Sends once; a protected environment is confirmed first when known, else when the server asks.
async function withProductionConfirm(
  send: (confirmProduction: boolean) => Promise<string>,
  knownProtected: boolean,
  confirm: () => Promise<boolean>,
): Promise<string | null> {
  if (knownProtected) return (await confirm()) ? send(true) : null;
  try {
    return await send(false);
  } catch (err) {
    if (!isProductionConfirm(err)) throw err;
    return (await confirm()) ? send(true) : null;
  }
}

// Continues a failed workflow run from its failed step, on the environment it used. Returns the
// new run's id, or null when the person declined to run on production.
export async function resumeRun(
  runId: string,
  opts: { workspaceId: string | null; protected: boolean; confirm: () => Promise<boolean> },
): Promise<string | null> {
  const send = async (confirmProduction: boolean) => {
    const body: ResumeRunRequest = confirmProduction ? { confirmProduction: true } : {};
    const started = await api('POST', `/runs/${encodeURIComponent(runId)}/resume`, {
      schema: StartedRun,
      body,
      workspaceId: opts.workspaceId,
    });
    return started.runId;
  };
  return withProductionConfirm(send, opts.protected, opts.confirm);
}

export const isProductionConfirm = (err: unknown): boolean =>
  isApiError(err) && err.code === 'CONFLICT' && err.message === PRODUCTION_CONFIRM;
