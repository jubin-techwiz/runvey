import { RunEvent, type RunStep, type RunSummary } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { runQuery, useCurrentWorkspaceId } from '@/api/queries.ts';

export type LiveStep = RunStep | 'running' | 'skipped' | 'off';
export type StepProgress = { attempt: number; nextInMs: number | null; lastStatus: number | null };

export type RunStream = {
  run: RunSummary | null;
  // Keyed by step path, "2" or "2.0" for a step inside a nested workflow.
  steps: Map<string, LiveStep>;
  // Names from step-start and step-skip, for steps that have not finished.
  names: Map<string, string>;
  progress: Map<string, StepProgress>;
  // A suite's members, by the test they run.
  children: Map<string, RunSummary>;
  // The step currently running, as "Step 2 of 6".
  current: { index: number; total: number } | null;
  completed: number;
  done: boolean;
};

const EMPTY: RunStream = {
  run: null,
  steps: new Map(),
  names: new Map(),
  progress: new Map(),
  children: new Map(),
  current: null,
  completed: 0,
  done: false,
};

export const pathKey = (path: number[]) => path.join('.');

export function applyEvent(s: RunStream, e: RunEvent): RunStream {
  switch (e.type) {
    case 'run-start':
      return { ...s, run: e.run };
    case 'step-start': {
      const steps = new Map(s.steps).set(pathKey(e.path), 'running');
      const names = new Map(s.names).set(pathKey(e.path), e.name);
      const top = e.path.length === 1 ? { index: e.path[0] ?? 0, total: e.total } : s.current;
      return { ...s, steps, names, current: top };
    }
    case 'step-progress': {
      const progress = new Map(s.progress).set(pathKey(e.path), {
        attempt: e.attempt,
        nextInMs: e.nextInMs,
        lastStatus: e.lastStatus,
      });
      return { ...s, progress };
    }
    case 'step-complete': {
      const key = pathKey(e.path);
      const progress = new Map(s.progress);
      progress.delete(key);
      return {
        ...s,
        steps: new Map(s.steps).set(key, e.step),
        progress,
        completed: s.completed + (e.path.length === 1 ? 1 : 0),
      };
    }
    case 'step-skip':
      return {
        ...s,
        steps: new Map(s.steps).set(pathKey(e.path), e.disabled ? 'off' : 'skipped'),
        names: new Map(s.names).set(pathKey(e.path), e.name),
      };
    case 'child-start':
    case 'child-complete':
      return { ...s, children: new Map(s.children).set(e.run.refId, e.run) };
    case 'run-complete':
      return { ...s, run: e.run, current: null, done: true };
  }
}

// Follows a run live over Server-Sent Events. The browser reconnects by itself and sends the last
// event id, so the server replays only what was missed; anything seen already is still ignored.
export function useRunStream(runId: string | null): RunStream {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [state, setState] = useState<RunStream>(EMPTY);

  useEffect(() => {
    setState(EMPTY);
    if (!runId || !workspaceId) return;
    const source = new EventSource(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/runs/${encodeURIComponent(runId)}/events`,
    );
    let lastId = 0;
    source.onmessage = (message) => {
      const id = Number(message.lastEventId);
      if (message.lastEventId && Number.isFinite(id)) {
        if (id <= lastId) return;
        lastId = id;
      }
      let parsed: ReturnType<typeof RunEvent.safeParse>;
      try {
        parsed = RunEvent.safeParse(JSON.parse(message.data as string));
      } catch {
        return;
      }
      if (!parsed.success) return;
      const event = parsed.data;
      setState((s) => applyEvent(s, event));
      if (event.type === 'run-complete') {
        // The server closes the stream; closing here stops the browser from reconnecting.
        source.close();
        void queryClient.invalidateQueries({ queryKey: runQuery(workspaceId, runId).queryKey });
        void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
        void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      }
    };
    return () => source.close();
  }, [runId, workspaceId, queryClient]);

  return state;
}
