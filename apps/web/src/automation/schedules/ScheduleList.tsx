import { type Schedule, StartedRun, type TestKind } from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play, Timer } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { schedulesQuery, useCurrentWorkspaceId, useEnvironments } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import { toast } from '@/components/Toaster.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { cn } from '@/lib/utils.ts';
import { isProductionConfirm } from '@/runs/start-run.ts';
import { RunStatus } from '@/runs/status.tsx';
import { formatDateTime } from '@/settings/format.ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { presetOf, whenWords } from './cron-presets.ts';
import { updateSchedule } from './schedule-api.ts';

export const KIND_WORD: Record<TestKind, string> = {
  'test-case': 'Test',
  workflow: 'Workflow',
  suite: 'Suite',
};

type Show = 'all' | 'failing' | 'paused';
const SHOWS: Array<{ id: Show; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'failing', label: 'Failing' },
  { id: 'paused', label: 'Paused' },
];

const isFailing = (s: Schedule) => s.alertState === 'failing' || s.consecutiveFailures > 0;

export function ScheduleList({ canWrite }: { canWrite: boolean }) {
  const workspaceId = useCurrentWorkspaceId();
  const { data, isPending, isError, refetch } = useQuery(schedulesQuery(workspaceId));
  const environments = useEnvironments().data?.environments ?? [];
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>('all');
  const queryClient = useQueryClient();
  // A schedule being turned back on that runs on production: asked about first.
  const [confirming, setConfirming] = useState<Schedule | null>(null);

  const toggle = useMutation({
    mutationFn: ({ s, confirm }: { s: Schedule; confirm: boolean }) =>
      updateSchedule(workspaceId, s.id, {
        enabled: !s.enabled,
        ...(confirm ? { confirmProduction: true } : {}),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] }),
    onError: (err, { s }) => {
      if (isProductionConfirm(err)) setConfirming(s);
      else toast(formErrorMessage(err));
    },
  });
  const runNow = useMutation({
    mutationFn: (s: Schedule) =>
      api('POST', `/schedules/${encodeURIComponent(s.id)}/run`, {
        schema: StartedRun,
        workspaceId,
      }),
    onSuccess: (_run, s) => {
      toast(`Started a run of ${s.name}. It's in Runs.`);
      void queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] });
    },
    onError: (err) => toast(formErrorMessage(err)),
  });

  if (isPending) return <PageSkeleton />;
  if (isError)
    return (
      <ErrorState
        title="Couldn't load schedules"
        body="Check that the server is running, then try again."
        onRetry={() => void refetch()}
      />
    );

  const schedules = data.schedules;
  if (schedules.length === 0) return <NoSchedules canWrite={canWrite} />;

  const needle = q.trim().toLowerCase();
  const shown = schedules.filter(
    (s) =>
      (show === 'all' || (show === 'failing' ? isFailing(s) : !s.enabled)) &&
      (!needle ||
        s.name.toLowerCase().includes(needle) ||
        (s.targetName ?? '').toLowerCase().includes(needle)),
  );
  const envOf = (id: string | null) => environments.find((e) => e.id === id) ?? null;

  return (
    <div className="grid gap-4 px-6 py-5">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          aria-label="Filter schedules"
          placeholder="Filter schedules"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-64 max-w-full"
        />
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
        <p className="text-sm text-muted-text">
          {schedules.length} {schedules.length === 1 ? 'schedule' : 'schedules'} · times are in each
          schedule's own time zone
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-muted-text">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                What runs
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                When
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Next run
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Last result
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Failing
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                On
              </th>
              {canWrite ? (
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={canWrite ? 8 : 7} className="px-3 py-6 text-center text-muted-text">
                  No schedules match.
                </td>
              </tr>
            ) : null}
            {shown.map((s) => {
              const env = envOf(s.environmentId);
              return (
                <tr key={s.id} className="border-t border-border align-top">
                  <td className="px-3 py-2.5">
                    <Link
                      to="/automation/schedules/$scheduleId"
                      params={{ scheduleId: s.id }}
                      className="font-medium text-text underline-offset-4 hover:underline"
                    >
                      {s.name}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-text">
                      {env ? env.name : "The test's own environment"}
                      {env?.protected ? <ProductionChip /> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    {s.targetMissing ? (
                      <span className="inline-flex rounded-full border border-warning/50 px-1.5 text-xs font-medium text-warning">
                        {KIND_WORD[s.target.kind]} deleted
                      </span>
                    ) : (
                      <span>{`${KIND_WORD[s.target.kind]} · ${s.targetName ?? ''}`}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div
                      className={presetOf(s.cron) === 'custom' ? 'font-mono text-xs' : undefined}
                    >
                      {whenWords(s.cron)}
                    </div>
                    <div className="text-xs text-muted-text">{s.timezone}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {s.nextRunAt ? formatDateTime(s.nextRunAt) : 'Paused'}
                  </td>
                  <td className="px-3 py-2.5">
                    {s.lastRun ? (
                      <Link
                        to="/runs/$runId"
                        params={{ runId: s.lastRun.runId }}
                        className="grid gap-0.5 underline-offset-4 hover:underline"
                      >
                        <RunStatus status={s.lastRun.status} />
                        <span className="text-xs text-muted-text">
                          {formatDateTime(s.lastRun.at)}
                        </span>
                      </Link>
                    ) : (
                      <span className="text-muted-text">Not run yet</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {s.consecutiveFailures > 0 ? (
                      <span className="font-medium text-danger">
                        {s.consecutiveFailures} in a row
                      </span>
                    ) : (
                      <span className="text-muted-text">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {canWrite ? (
                      <ScheduleSwitch
                        schedule={s}
                        disabled={toggle.isPending}
                        onToggle={() => toggle.mutate({ s, confirm: false })}
                      />
                    ) : (
                      <span>{s.enabled ? 'On' : 'Paused'}</span>
                    )}
                  </td>
                  {canWrite ? (
                    <td className="px-3 py-2.5 text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Run ${s.name} now`}
                        disabled={s.targetMissing || runNow.isPending}
                        onClick={() => runNow.mutate(s)}
                      >
                        <Play aria-hidden="true" />
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <AlertDialog open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Turn this schedule on for production?</AlertDialogTitle>
          <AlertDialogDescription>
            {confirming?.name} runs on a protected environment, with nobody watching. Its runs use
            that environment's real data and credentials.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirming && toggle.mutate({ s: confirming, confirm: true })}
            >
              Turn on
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function ScheduleSwitch({
  schedule,
  disabled,
  onToggle,
}: {
  schedule: Schedule;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={schedule.enabled}
      aria-label={`${schedule.name} on`}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'relative h-5 w-9 rounded-full border border-border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
        schedule.enabled ? 'bg-primary' : 'bg-surface',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute top-0.5 size-3.5 rounded-full bg-background transition-[left]',
          schedule.enabled ? 'left-4.5' : 'left-0.5',
        )}
      />
    </button>
  );
}

function NoSchedules({ canWrite }: { canWrite: boolean }) {
  return (
    <section className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface text-muted-text">
        <Timer className="size-6" aria-hidden="true" />
      </div>
      <h2 className="text-base font-semibold">Run a suite every morning</h2>
      <p className="mt-2 text-sm text-muted-text">
        A schedule runs a test, workflow or suite on a timetable, on the environment you choose, and
        tells your team when it starts failing.
      </p>
      <ol className="mt-5 grid gap-2 text-left text-sm">
        {['Pick what to run', 'Pick when: weekdays at 09:00', 'Pick who hears about failures'].map(
          (step, i) => (
            <li key={step} className="flex items-center gap-2">
              <span className="flex size-5 items-center justify-center rounded-full bg-surface text-xs font-medium text-muted-text">
                {i + 1}
              </span>
              {step}
            </li>
          ),
        )}
      </ol>
      <div className="mt-6">
        {canWrite ? (
          <Button asChild>
            <Link to="/automation/schedules/new">New schedule</Link>
          </Button>
        ) : (
          <p className="text-sm text-muted-text">
            You can see schedules here once an editor adds one.
          </p>
        )}
      </div>
    </section>
  );
}
