import { ErrorEnvelope, HELP_ASK_MAX_HISTORY, WORKSPACE_HEADER } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useMatches } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readSse } from '@/ai/read-sse.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { type AskItem, useAiPanel } from '@/app-shell/ai-panel-state.tsx';

const LOST = 'The connection to Runvey was lost before the answer finished.';
// These say why AI can't run at all; the status query is refreshed so the panel shows why.
const UNAVAILABLE = new Set(['ai_not_configured', 'ai_disabled', 'ai_quota']);
let seq = 0;

// The route pattern of the page the person is on ("/tests/$testId"), as help screens name it.
export function useScreen(): string {
  const matches = useMatches();
  const path = matches.at(-1)?.fullPath ?? '/';
  return path.length > 1 ? path.replace(/\/$/, '') : path;
}

// Ask AI: posts the question with this page's route and the last exchanges, and reads the
// answer as it streams. The exchanges live in the panel's state only.
export function useAsk() {
  const { askItems: items, setAskItems } = useAiPanel();
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const screen = useScreen();
  const [streaming, setStreaming] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => () => controller.current?.abort(), []);
  // New question (in the panel's header) clears the exchanges; an answer still streaming stops
  // with them, so the next question isn't ignored and no more tokens are spent on the old one.
  useEffect(() => {
    if (items.length === 0) controller.current?.abort();
  }, [items.length]);

  const patch = useCallback(
    (id: string, change: Partial<AskItem>) =>
      setAskItems((all) => all.map((i) => (i.id === id ? { ...i, ...change } : i))),
    [setAskItems],
  );

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || controller.current) return;
      const history = itemsRef.current
        .filter((i) => i.state === 'done' && !i.notCovered && i.answer)
        .slice(-HELP_ASK_MAX_HISTORY)
        .map((i) => ({ question: i.question, answer: i.answer }));
      const id = `ask-${++seq}`;
      setAskItems((all) => [
        ...all,
        {
          id,
          question: q,
          answer: '',
          state: 'streaming',
          citations: [],
          notCovered: false,
          closest: [],
        },
      ]);
      setStreaming(true);
      const c = new AbortController();
      controller.current = c;
      const fail = (message: string, code?: string) => {
        patch(id, { state: 'error', error: message });
        if (code && UNAVAILABLE.has(code))
          void queryClient.invalidateQueries({ queryKey: ['ai', 'status', workspaceId] });
      };
      try {
        const headers: Record<string, string> = {
          accept: 'text/event-stream',
          'content-type': 'application/json',
        };
        if (workspaceId) headers[WORKSPACE_HEADER] = workspaceId;
        const res = await fetch('/api/ai/help/ask', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          signal: c.signal,
          body: JSON.stringify({ question: q, screen, history }),
        });
        if (!res.ok) {
          const env = ErrorEnvelope.safeParse(await res.json().catch(() => null));
          if (env.success) fail(env.data.error.message, env.data.error.code);
          else fail(`Runvey answered ${res.status}.`);
          return;
        }
        let answer = '';
        let finished = false;
        for await (const e of readSse(res)) {
          const data = e.data as Record<string, unknown>;
          if (e.event === 'delta' && typeof data.text === 'string') {
            answer += data.text;
            patch(id, { answer });
          } else if (e.event === 'done') {
            finished = true;
            patch(id, {
              state: 'done',
              citations: (data.citations as AskItem['citations']) ?? [],
              notCovered: data.notCovered === true,
              closest: (data.closest as AskItem['closest']) ?? [],
            });
          } else if (e.event === 'error') {
            finished = true;
            fail(String(data.message), String(data.code ?? ''));
          }
        }
        if (!finished) fail(LOST);
        void queryClient.invalidateQueries({ queryKey: ['ai', 'usage', workspaceId] });
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') patch(id, { state: 'stopped' });
        else fail(LOST);
      } finally {
        if (controller.current === c) controller.current = null;
        setStreaming(false);
      }
    },
    [patch, queryClient, screen, setAskItems, workspaceId],
  );

  const stop = useCallback(() => controller.current?.abort(), []);
  const reset = useCallback(() => {
    controller.current?.abort();
    setAskItems(() => []);
  }, [setAskItems]);

  return { items, ask, stop, reset, streaming };
}
