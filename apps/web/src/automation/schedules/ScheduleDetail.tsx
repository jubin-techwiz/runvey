import { OkResponse, type Schedule } from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Pause, Pencil, Play, Power, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '@/api/client.ts';
import {
  alertChannelsQuery,
  useCurrentWorkspace,
  useCurrentWorkspaceId,
  useEnvironments,
} from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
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
import { whenWords } from './cron-presets.ts';
import { formatInZone } from './ScheduleForm.tsx';
import { ScheduleHistory } from './ScheduleHistory.tsx';
import { KIND_WORD } from './ScheduleList.tsx';
import { Breadcrumb } from './SchedulePage.tsx';
import { useRunNow, useToggleSchedule } from './schedule-actions.tsx';

const OVERLAP_WORDS = { skip: 'skips overlaps', queue: 'runs overlaps after' } as const;
const NOTIFY_WORDS = {
  'state-change': 'When it starts failing and when it passes again',
  'every-failure': 'After every failed run',
} as const;

// One schedule: what it runs and when, its next run, and its history.
export function ScheduleDetail({ schedule }: { schedule: Schedule }) {
  const workspace = useCurrentWorkspace();
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const workspaceId = useCurrentWorkspaceId();
  const environments = useEnvironments().data?.environments ?? [];
  const channels = useQuery(alertChannelsQuery(workspaceId)).data?.channels ?? [];
  const env = environments.find((e) => e.id === schedule.environmentId) ?? null;
  const [runError, setRunError] = useState<string | null>(null);
  const runNow = useRunNow(setRunError);
  const toggle = useToggleSchedule();
  const [deleting, setDeleting] = useState(false);
  const alertNames = channels
    .filter((c) => schedule.notify.channelIds.includes(c.id))
    .map((c) => c.name);

  return (
    <>
      <Breadcrumb current={schedule.name} />
      <header className="flex flex-wrap items-start justify-between gap-4 border-b px-6 py-5">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{schedule.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            {schedule.consecutiveFailures > 0 ? (
              <span className="rounded-full border border-danger/50 px-2 py-0.5 font-medium text-danger">
                {`Failing · ${schedule.consecutiveFailures} in a row`}
              </span>
            ) : null}
            {schedule.enabled ? null : (
              <span className="rounded-full border border-border px-2 py-0.5 font-medium text-muted-text">
                Paused
              </span>
            )}
          </div>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={schedule.targetMissing || runNow.pending}
              onClick={() => {
                setRunError(null);
                runNow.runNow(schedule);
              }}
            >
              <Play aria-hidden="true" />
              Run now
            </Button>
            <Button
              variant="outline"
              disabled={toggle.pending}
              onClick={() => toggle.toggle(schedule)}
            >
              {schedule.enabled ? <Pause aria-hidden="true" /> : <Power aria-hidden="true" />}
              {schedule.enabled ? 'Pause' : 'Turn on'}
            </Button>
            <Button variant="outline" asChild>
              <Link
                to="/automation/schedules/$scheduleId"
                params={{ scheduleId: schedule.id }}
                search={{ edit: true }}
              >
                <Pencil aria-hidden="true" />
                Edit
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setDeleting(true)}>
              <Trash2 aria-hidden="true" />
              Delete
            </Button>
          </div>
        ) : null}
      </header>
      <div className="grid gap-6 px-6 py-5">
        <FormAlert message={runError} />
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Fact label="Next run">
            {schedule.nextRunAt ? (
              <>
                {formatInZone(schedule.nextRunAt, schedule.timezone)}
                <span className="block text-xs text-muted-text">{schedule.timezone}</span>
              </>
            ) : (
              <>
                Paused
                <span className="block text-xs text-muted-text">
                  Turn it on to plan the next run.
                </span>
              </>
            )}
          </Fact>
          <Fact label="What runs">
            {schedule.targetMissing
              ? `${KIND_WORD[schedule.target.kind]} deleted`
              : `${KIND_WORD[schedule.target.kind]} · ${schedule.targetName ?? ''}`}
            <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-text">
              {env
                ? `on ${env.name}`
                : schedule.target.kind === 'suite'
                  ? 'with no environment'
                  : "on the test's own environment"}
              {env?.protected ? <ProductionChip /> : null}
            </span>
          </Fact>
          <Fact label="When">
            {whenWords(schedule.cron)}
            <span className="block text-xs text-muted-text">
              <span className="font-mono">{schedule.cron}</span>
              {` · ${schedule.timezone} · ${OVERLAP_WORDS[schedule.overlap]}`}
            </span>
          </Fact>
          <Fact label="Alerts">
            {alertNames.length ? alertNames.join(', ') : 'No alerts'}
            {alertNames.length ? (
              <span className="block text-xs text-muted-text">
                {NOTIFY_WORDS[schedule.notify.on]}
              </span>
            ) : null}
          </Fact>
        </dl>
        <ScheduleHistory schedule={schedule} />
      </div>
      {toggle.dialog}
      <DeleteDialog schedule={schedule} open={deleting} onOpenChange={setDeleting} />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <dt className="text-xs font-medium text-muted-text">{label}</dt>
      <dd className="mt-1 text-sm text-text">{children}</dd>
    </div>
  );
}

function DeleteDialog({
  schedule,
  open,
  onOpenChange,
}: {
  schedule: Schedule;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: () =>
      api('DELETE', `/schedules/${encodeURIComponent(schedule.id)}`, {
        schema: OkResponse,
        workspaceId,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] });
      toast(`Deleted ${schedule.name}. Its runs stay in Runs.`);
      void navigate({ to: '/automation' });
    },
  });
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) del.reset();
        onOpenChange(o);
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{`Delete ${schedule.name}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          Its timetable and alert settings are removed. Its runs stay in Runs.
        </AlertDialogDescription>
        <FormAlert message={del.error ? formErrorMessage(del.error) : null} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={del.isPending}
            onClick={(e) => {
              // Stay open until it's gone, so a refusal (busy) is shown here.
              e.preventDefault();
              del.mutate();
            }}
          >
            Delete schedule
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
