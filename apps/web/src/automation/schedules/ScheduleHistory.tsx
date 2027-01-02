import { type RunSummary, type Schedule, ScheduleEventList } from '@runvey/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { runsQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { RunStatus } from '@/runs/status.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { formatInZone } from './ScheduleForm.tsx';

// The newest runs a schedule's history shows, beside its kept skipped and missed entries.
const HISTORY_RUNS = 50;

export const scheduleEventsQuery = (workspaceId: string | null, id: string) =>
  queryOptions({
    queryKey: ['schedule-events', workspaceId, id],
    queryFn: ({ signal }) =>
      api('GET', `/schedules/${encodeURIComponent(id)}/events`, {
        schema: ScheduleEventList,
        workspaceId,
        signal,
      }),
  });

type Row =
  | { type: 'run'; at: string; run: RunSummary }
  | { type: 'event'; at: string; id: string; reason: string };

type Show = 'all' | 'runs' | 'events';
const SHOWS: Array<{ id: Show; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'runs', label: 'Runs' },
  { id: 'events', label: 'Skipped and missed' },
];

// What the run's alerts said, one line per channel.
function alertLines(run: RunSummary): Array<{ text: string; ok: boolean }> {
  if (!run.alerts?.length)
    return [{ text: run.startedBy ? 'None: Run now never alerts' : 'None', ok: true }];
  return run.alerts.map((a) =>
    a.ok
      ? {
          text: `${a.channelName}: ${a.kind === 'failed' ? 'started failing' : 'passing again'}`,
          ok: true,
        }
      : { text: `${a.channelName} didn't arrive: ${a.error ?? 'no reason given'}`, ok: false },
  );
}

// A schedule's runs merged with the times it skipped or missed, newest first.
export function ScheduleHistory({ schedule }: { schedule: Schedule }) {
  const workspaceId = useCurrentWorkspaceId();
  const [show, setShow] = useState<Show>('all');
  const runs = useQuery(
    runsQuery(workspaceId, {
      trigger: 'schedule',
      triggerRefId: schedule.id,
      pageSize: HISTORY_RUNS,
    }),
  );
  const events = useQuery(scheduleEventsQuery(workspaceId, schedule.id));

  const rows: Row[] = [
    ...(show === 'events'
      ? []
      : (runs.data?.runs ?? []).map(
          (run): Row => ({ type: 'run', at: run.startedAt ?? run.createdAt, run }),
        )),
    ...(show === 'runs'
      ? []
      : (events.data?.events ?? []).map(
          (e): Row => ({ type: 'event', at: e.at, id: e.id, reason: e.reason }),
        )),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <section aria-labelledby="schedule-history" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="schedule-history" className="text-base font-semibold">
          History
        </h2>
        <fieldset className="flex rounded-md border border-border p-0.5">
          <legend className="sr-only">Show</legend>
          {SHOWS.map((o) => (
            <button
              key={o.id}
              type="button"
              aria-pressed={show === o.id}
              onClick={() => setShow(o.id)}
              className={cn(
                'rounded-sm px-2.5 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                show === o.id ? 'bg-surface-hover text-text' : 'text-muted-text hover:text-text',
              )}
            >
              {o.label}
            </button>
          ))}
        </fieldset>
      </div>
      {runs.isError || events.isError ? (
        <ErrorState
          title="Couldn't load the history"
          body="Check that the server is running, then try again."
          onRetry={() => {
            void runs.refetch();
            void events.refetch();
          }}
        />
      ) : runs.isPending || events.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table aria-labelledby="schedule-history" className="w-full text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Due
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  What happened
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Result
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Took
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Alerts
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted-text">
                    {show === 'events'
                      ? 'Nothing was skipped or missed.'
                      : "This schedule hasn't run yet."}
                  </td>
                </tr>
              ) : null}
              {rows.map((row) => (
                <tr
                  key={row.type === 'run' ? row.run.id : row.id}
                  className="border-t border-border align-top"
                >
                  <th scope="row" className="px-3 py-2.5 font-normal whitespace-nowrap">
                    {formatInZone(row.at, schedule.timezone)}
                  </th>
                  {row.type === 'event' ? (
                    <>
                      <td className="px-3 py-2.5 text-muted-text">{row.reason}</td>
                      <td className="px-3 py-2.5 text-muted-text">—</td>
                      <td className="px-3 py-2.5 text-muted-text">—</td>
                      <td className="px-3 py-2.5 text-muted-text">—</td>
                    </>
                  ) : (
                    <RunCells run={row.run} />
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-text">
        Keeps the newest {schedule.retention.keepRuns} runs of this schedule and failed ones for{' '}
        {schedule.retention.keepFailedDays} days. Skipped and missed entries keep the newest 20.
      </p>
    </section>
  );
}

function RunCells({ run }: { run: RunSummary }) {
  return (
    <>
      <td className="px-3 py-2.5">
        <Link
          to="/runs/$runId"
          params={{ runId: run.id }}
          className="font-medium text-text underline-offset-4 hover:underline"
        >
          {`Run #${run.runNumber}`}
        </Link>
        {run.startedBy ? (
          <div className="text-xs text-muted-text">{`Run now · ${run.startedBy.name}`}</div>
        ) : null}
      </td>
      <td className="px-3 py-2.5">
        <RunStatus status={run.status} />
        {run.counts.total > 0 ? (
          <div className="text-xs text-muted-text">
            {run.counts.passed} of {run.counts.total}
          </div>
        ) : null}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {run.durationMs === null ? '—' : formatDuration(run.durationMs)}
      </td>
      <td className="px-3 py-2.5">
        <ul className="grid gap-0.5 text-xs">
          {alertLines(run).map((line) => (
            <li key={line.text} className={line.ok ? 'text-muted-text' : 'text-danger'}>
              {line.text}
            </li>
          ))}
        </ul>
      </td>
    </>
  );
}
