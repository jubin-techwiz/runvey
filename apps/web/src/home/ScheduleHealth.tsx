import type { HomeSummary } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { CirclePause } from 'lucide-react';
import { RunStatus } from '@/runs/status.tsx';
import { formatDateTime } from '@/settings/format.ts';

// How the schedules are doing: failing ones first (the server orders them), at most five.
export function ScheduleHealth({
  schedules,
  canWrite,
}: {
  schedules: HomeSummary['schedules'];
  canWrite: boolean;
}) {
  return (
    <section
      aria-label="Schedules"
      className="grid content-start gap-3 rounded-lg border border-border p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Schedules</h2>
        <Link to="/automation" className="text-xs text-muted-text hover:underline">
          All schedules
        </Link>
      </div>
      {schedules.length === 0 ? (
        <div className="grid gap-2 text-sm text-muted-text">
          <p>
            No schedules yet. Run a suite every morning, and hear about it when it starts failing.
          </p>
          {canWrite ? (
            <Link
              to="/automation/schedules/new"
              className="w-fit font-medium text-primary underline-offset-4 hover:underline"
            >
              New schedule
            </Link>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-2 text-sm">
          {schedules.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-3">
              <div className="grid min-w-0">
                <Link
                  to="/automation/schedules/$scheduleId"
                  params={{ scheduleId: s.id }}
                  className="truncate font-medium hover:underline"
                >
                  {s.name}
                </Link>
                <span className="text-xs text-muted-text">
                  {s.enabled && s.nextRunAt ? `Next: ${formatDateTime(s.nextRunAt)}` : 'Paused'}
                </span>
              </div>
              <span className="shrink-0 text-xs">
                {s.consecutiveFailures > 0 ? (
                  <span className="font-medium text-danger">
                    {`${s.consecutiveFailures} failed in a row`}
                  </span>
                ) : s.lastStatus ? (
                  <RunStatus status={s.lastStatus} />
                ) : s.enabled ? (
                  <span className="text-muted-text">Not run yet</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-muted-text">
                    <CirclePause aria-hidden="true" className="size-3.5" />
                    Paused
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
