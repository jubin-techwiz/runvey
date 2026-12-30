import { OkResponse } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { MonitorPlay, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspace } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { formatDuration } from '@/lib/format.ts';
import { LiveView } from '@/live/LiveView.tsx';
import { Button } from '@/ui/button.tsx';
import { RunStatus } from './status.tsx';
import type { RunStream } from './use-run-stream.ts';

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// "Attempt 3 · next in 5 s": what a polling step is doing.
export const attemptText = (p: { attempt: number; nextInMs: number | null }) =>
  p.nextInMs === null
    ? `Attempt ${p.attempt}`
    : `Attempt ${p.attempt} · next in ${Math.round(p.nextInMs / 1000)} s`;

// The bar under the editor while a run goes: where it is, what passed, Cancel; then the result
// and a link to the run. It stays after the run ends until another run starts.
export function RunBar({
  runId,
  stream,
  mayBrowse = false,
}: {
  runId: string;
  stream: RunStream;
  // The run may reach a browser step, so it offers a live view while it runs.
  mayBrowse?: boolean;
}) {
  const workspaceId = useCurrentWorkspace()?.id ?? null;
  const [watching, setWatching] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const { run, done, current } = stream;

  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [done]);

  const passed = [...stream.steps].filter(
    ([key, s]) => !key.includes('.') && typeof s === 'object' && s.status === 'passed',
  ).length;
  const suitePassed = [...stream.children.values()].filter((c) => c.status === 'passed').length;
  const env = run?.environment?.name;
  const elapsed = run?.startedAt ? now - new Date(run.startedAt).getTime() : 0;

  const cancel = async () => {
    setCancelling(true);
    setFailure(null);
    try {
      await api('POST', `/runs/${encodeURIComponent(runId)}/cancel`, {
        schema: OkResponse,
        workspaceId,
      });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  const where = done
    ? run?.durationMs != null
      ? formatDuration(run.durationMs)
      : null
    : [
        current ? `Step ${current.index + 1} of ${current.total}` : 'Starting',
        env ? `on ${env}` : null,
      ]
        .filter(Boolean)
        .join(' ') + (run?.startedAt ? ` · ${clock(elapsed)}` : '');

  const liveUrl =
    mayBrowse && !done && workspaceId
      ? `/api/live/runs/${encodeURIComponent(runId)}?workspace=${encodeURIComponent(workspaceId)}`
      : null;

  return (
    <section
      aria-label="Run"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-raised px-4 py-3 text-sm"
    >
      <RunStatus status={run?.status ?? 'queued'} />
      {where ? <span className="text-muted-text">{where}</span> : null}
      <span className="text-muted-text" aria-live="polite">
        {run?.kind === 'suite' ? `${suitePassed} passed` : `${passed} passed`}
      </span>
      {failure ? (
        <span role="alert" className="text-danger">
          {failure}
        </span>
      ) : null}
      <span className="ml-auto flex items-center gap-2">
        {liveUrl ? (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={watching}
            onClick={() => setWatching(!watching)}
          >
            <MonitorPlay aria-hidden="true" />
            {watching ? 'Hide live view' : 'Show live view'}
          </Button>
        ) : null}
        {!done ? (
          <Button variant="outline" size="sm" disabled={cancelling} onClick={() => void cancel()}>
            <Square aria-hidden="true" />
            Cancel run
          </Button>
        ) : run ? (
          <Link to="/runs/$runId" params={{ runId }} className="font-medium hover:underline">
            Open run #{run.runNumber}
          </Link>
        ) : null}
      </span>
      {liveUrl && watching ? (
        <div className="w-full max-w-4xl">
          <LiveView url={liveUrl} interactive={false} />
        </div>
      ) : null}
    </section>
  );
}
