import {
  AI_PROPOSALS,
  type AiActionName,
  type AiActionRequest,
  AiActionResponse,
  type AiProposalFor,
} from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';

type SubjectOf<A extends AiActionName> = Extract<AiActionRequest, { action: A }>['subject'];
export type AiActionData<A extends AiActionName> = Omit<AiActionResponse, 'proposal'> & {
  proposal: AiProposalFor<A>;
};
export type AiActionError = { code: string; message: string };

// One AI action (explain, fix, review…) for a page: run it, stop it, and its proposal or error.
// A result the server cached comes back the same way; `fresh` asks for a new one.
export function useAiAction<A extends AiActionName>(action: A) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [data, setData] = useState<AiActionData<A> | null>(null);
  const [error, setError] = useState<AiActionError | null>(null);
  const [isPending, setPending] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setPending(false);
  }, []);

  const run = useCallback(
    (subject: SubjectOf<A>, opts: { fresh?: boolean } = {}) => {
      controller.current?.abort();
      const c = new AbortController();
      controller.current = c;
      setPending(true);
      setError(null);
      void (async () => {
        try {
          const res = await api('POST', `/ai/actions/${action}`, {
            body: { action, subject, ...(opts.fresh ? { fresh: true } : {}) },
            schema: AiActionResponse,
            workspaceId,
            signal: c.signal,
          });
          const proposal = AI_PROPOSALS[action].parse(res.proposal) as AiProposalFor<A>;
          if (controller.current !== c) return;
          setData({ ...res, proposal });
          // The workspace's usage and cap state moved.
          void queryClient.invalidateQueries({ queryKey: ['ai', 'usage', workspaceId] });
        } catch (err) {
          if (controller.current !== c || (err as Error)?.name === 'AbortError') return;
          setError(
            isApiError(err)
              ? { code: err.code, message: err.message }
              : { code: 'ai_bad_output', message: "The AI's answer couldn't be used. Try again." },
          );
        } finally {
          if (controller.current === c) {
            controller.current = null;
            setPending(false);
          }
        }
      })();
    },
    [action, workspaceId, queryClient],
  );

  const reset = useCallback(() => {
    stop();
    setData(null);
    setError(null);
  }, [stop]);

  return { run, stop, reset, data, error, isPending };
}
