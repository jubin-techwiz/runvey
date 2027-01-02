import type {
  NotifyOn,
  Schedule,
  ScheduleCatchUp,
  ScheduleOverlap,
  SchedulePreview,
  TestKind,
} from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useState } from 'react';
import {
  alertChannelsQuery,
  testsQuery,
  useCurrentWorkspaceId,
  useEnvironments,
} from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { EnvironmentCheckFor, useRunEnvironment } from '@/environments/EnvironmentGaps.tsx';
import { LearnMore } from '@/help/LearnMore.tsx';
import { cn } from '@/lib/utils.ts';
import { isProductionConfirm } from '@/runs/start-run.ts';
import { clearPendingCron, peekPendingCron, useCronReceiver } from '@/tools/cron/cron-handoff.ts';
import { useOpenTool } from '@/tools/tool-dialog-state.tsx';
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
import { NativeSelect } from '@/ui/native-select.tsx';
import { KIND_LABEL, kindOf } from '../alerts/ChannelDialog.tsx';
import { PRESETS, type PresetId, presetOf, whenWords } from './cron-presets.ts';
import { KIND_WORD, noEnvironmentLabel } from './ScheduleList.tsx';
import { createSchedule, previewSchedule, updateSchedule } from './schedule-api.ts';
import { browserTimeZone, isTimeZone, TimezoneCombobox } from './TimezoneCombobox.tsx';

const KINDS: TestKind[] = ['suite', 'workflow', 'test-case'];
const PREVIEW_DEBOUNCE_MS = 300;
const DEFAULT_PRESET: PresetId = 'weekdays-9';

// The next runs, as they will happen in the schedule's own zone.
export const formatInZone = (iso: string, zone: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));

type Preview = SchedulePreview | { valid: null };

// The next five times a cron expression fires in a zone, asked of the server once typing pauses.
function usePreview(cron: string, zone: string): Preview {
  const workspaceId = useCurrentWorkspaceId();
  const [preview, setPreview] = useState<Preview>({ valid: null });
  useEffect(() => {
    setPreview({ valid: null });
    if (!isTimeZone(zone)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      previewSchedule(workspaceId, cron, zone, controller.signal)
        .then(setPreview)
        .catch((err: unknown) => {
          if ((err as Error)?.name !== 'AbortError')
            setPreview({ valid: false, message: formErrorMessage(err) });
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [cron, zone, workspaceId]);
  return preview;
}

const intIn = (text: string, min: number, max: number): number | null => {
  const n = Number(text);
  return text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

// Create a schedule, or edit one (schedule given). Saving on a protected environment asks first.
export function ScheduleForm({
  schedule,
  onSaved,
}: {
  schedule?: Schedule;
  onSaved: (saved: Schedule) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const environments = useEnvironments().data?.environments ?? [];
  const channels = useQuery(alertChannelsQuery(workspaceId)).data?.channels ?? [];

  const [name, setName] = useState(schedule?.name ?? '');
  const [kind, setKind] = useState<TestKind>(schedule?.target.kind ?? 'suite');
  const [targetId, setTargetId] = useState(schedule?.target.id ?? '');
  const [environmentId, setEnvironmentId] = useState(schedule?.environmentId ?? '');
  // An expression handed over from Cron Studio, for a new schedule.
  const [incoming] = useState(() => (schedule ? null : peekPendingCron()));
  useEffect(() => {
    if (incoming) clearPendingCron();
  }, [incoming]);
  const [preset, setPreset] = useState<PresetId | 'custom'>(
    schedule ? presetOf(schedule.cron) : incoming ? presetOf(incoming.expr) : DEFAULT_PRESET,
  );
  const [customCron, setCustomCron] = useState(schedule?.cron ?? incoming?.expr ?? '');
  const [timezone, setTimezone] = useState(
    schedule?.timezone ?? incoming?.zone ?? browserTimeZone(),
  );
  const [overlap, setOverlap] = useState<ScheduleOverlap>(schedule?.overlap ?? 'skip');
  const [catchUp, setCatchUp] = useState<ScheduleCatchUp>(schedule?.catchUp ?? 'skip');
  const [channelIds, setChannelIds] = useState<string[]>(schedule?.notify.channelIds ?? []);
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(schedule?.notify.on ?? 'state-change');
  const [afterFailures, setAfterFailures] = useState(String(schedule?.notify.afterFailures ?? 1));
  const [keepRuns, setKeepRuns] = useState(String(schedule?.retention.keepRuns ?? 50));
  const [keepFailedDays, setKeepFailedDays] = useState(
    String(schedule?.retention.keepFailedDays ?? 30),
  );
  const [confirming, setConfirming] = useState(false);

  const cron =
    preset === 'custom' ? customCron : (PRESETS.find((p) => p.id === preset)?.cron ?? '');
  const preview = usePreview(cron, timezone);
  const openTool = useOpenTool();
  // Cron Studio, opened over this form, hands its expression back here.
  useCronReceiver((pick) => {
    setPreset(presetOf(pick.expr));
    setCustomCron(pick.expr);
    setTimezone(pick.zone);
  });
  const zoneOk = isTimeZone(timezone);
  const targets = useQuery(testsQuery(workspaceId, { kind, pageSize: 100 })).data?.tests ?? [];
  const target = targets.find((t) => t.id === targetId);
  const env = environments.find((e) => e.id === environmentId) ?? null;
  // '' for a test means its own environment; undefined while that loads.
  const runsOn = useRunEnvironment({ kind, id: targetId }, environmentId, environments);
  const numbers = {
    afterFailures: intIn(afterFailures, 1, 10),
    keepRuns: intIn(keepRuns, 1, 500),
    keepFailedDays: intIn(keepFailedDays, 0, 365),
  };

  const save = useMutation({
    mutationFn: (confirm: boolean) => {
      const body = {
        name: name.trim(),
        target: { kind, id: targetId },
        environmentId: environmentId || null,
        cron,
        timezone,
        overlap,
        catchUp,
        retention: {
          keepRuns: numbers.keepRuns ?? 50,
          keepFailedDays: numbers.keepFailedDays ?? 30,
        },
        notify: { channelIds, on: notifyOn, afterFailures: numbers.afterFailures ?? 1 },
        ...(confirm ? { confirmProduction: true } : {}),
      };
      return schedule
        ? updateSchedule(workspaceId, schedule.id, body)
        : createSchedule(workspaceId, body);
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['schedule', workspaceId, saved.id] }),
        queryClient.invalidateQueries({ queryKey: ['home', workspaceId] }),
      ]);
      toast(
        saved.nextRunAt
          ? `Saved. The first run is ${formatInZone(saved.nextRunAt, saved.timezone)} (${saved.timezone}).`
          : "Saved. It's paused, so it won't run until you turn it on.",
      );
      onSaved(saved);
    },
    onError: (err) => {
      // The target's own environment turned out to be protected.
      if (isProductionConfirm(err)) setConfirming(true);
    },
  });

  const canSave =
    name.trim() !== '' &&
    targetId !== '' &&
    zoneOk &&
    preview.valid === true &&
    numbers.afterFailures !== null &&
    numbers.keepRuns !== null &&
    numbers.keepFailedDays !== null &&
    !save.isPending;
  const serverError = save.error && !isProductionConfirm(save.error) ? save.error : null;

  const submit = () => {
    if (!canSave) return;
    if (env?.protected) setConfirming(true);
    else save.mutate(false);
  };

  return (
    <div className="grid gap-6 px-6 py-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <form
        className="grid max-w-2xl gap-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormAlert message={serverError ? formErrorMessage(serverError) : null} />
        <FormField label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </FormField>

        <Section legend="What to run">
          <Segmented
            name="kind"
            label="Kind"
            value={kind}
            options={KINDS.map((k) => ({ id: k, label: KIND_WORD[k] }))}
            onChange={(k) => {
              setKind(k);
              setTargetId('');
            }}
          />
          <FormField label={KIND_WORD[kind]}>
            <NativeSelect value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">
                {targets.length ? `Choose a ${KIND_WORD[kind].toLowerCase()}` : 'None yet'}
              </option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </Section>

        <div className="grid gap-1.5">
          <FormField
            label="Environment"
            hint={
              kind === 'suite'
                ? "A suite has no environment of its own, so pick one or it runs with none. The one picked in the header doesn't apply."
                : "A schedule always runs on this environment. The one picked in the header doesn't apply."
            }
          >
            <NativeSelect value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>
              <option value="">{noEnvironmentLabel(kind)}</option>
              {environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.protected ? `${e.name} (protected)` : e.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {env?.protected ? (
            <p className="text-xs font-medium text-danger">
              {env.name} is protected. You'll be asked to confirm when you save.
            </p>
          ) : null}
          {targetId !== '' && runsOn !== undefined ? (
            <EnvironmentCheckFor environment={runsOn} target={{ kind, id: targetId }} />
          ) : null}
        </div>

        <Section legend="When">
          <div className="grid gap-1.5">
            {PRESETS.map((p) => (
              <Radio
                key={p.id}
                name="preset"
                checked={preset === p.id}
                onChange={() => setPreset(p.id)}
                label={p.label}
                note={p.cron}
                mono
              />
            ))}
            <Radio
              name="preset"
              checked={preset === 'custom'}
              onChange={() => {
                if (preset !== 'custom') setCustomCron(cron);
                setPreset('custom');
              }}
              label="Custom"
            />
          </div>
          {preset === 'custom' ? (
            <FormField
              label="Cron expression"
              hint="Five fields: minute, hour, day of month, month, day of week. At most once a minute."
              error={preview.valid === false ? preview.message : undefined}
            >
              <Input
                className="font-mono"
                value={customCron}
                onChange={(e) => setCustomCron(e.target.value)}
                maxLength={120}
                spellCheck={false}
                autoComplete="off"
              />
            </FormField>
          ) : null}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openTool('cron-studio', { expr: cron, zone: timezone })}
            >
              Open Cron Studio
            </Button>
            <LearnMore topic="cron" about="cron expressions" />
          </div>
          <FormField
            label="Time zone"
            hint="Starts at your browser's zone. Times follow daylight saving in this zone."
            error={zoneOk ? undefined : 'Pick a time zone from the list.'}
          >
            <TimezoneCombobox value={timezone} onChange={setTimezone} />
          </FormField>
        </Section>

        <Section legend="If the previous run is still going">
          <Radio
            name="overlap"
            checked={overlap === 'skip'}
            onChange={() => setOverlap('skip')}
            label="Skip this run"
            note="The skip is noted in the schedule's history."
          />
          <Radio
            name="overlap"
            checked={overlap === 'queue'}
            onChange={() => setOverlap('queue')}
            label="Run it after"
            note="Starts when the previous run ends. At most one waits."
          />
        </Section>

        <Section legend="If Runvey wasn't running at that time">
          <Radio
            name="catch-up"
            checked={catchUp === 'skip'}
            onChange={() => setCatchUp('skip')}
            label="Skip missed runs"
            note="Each one is noted as missed. The next run is on time."
          />
          <Radio
            name="catch-up"
            checked={catchUp === 'run-once'}
            onChange={() => setCatchUp('run-once')}
            label="Run once when Runvey is back"
            note="However many were missed, it runs one time."
          />
        </Section>

        <Section legend="Alerts">
          {channels.length ? (
            <div className="grid gap-1.5">
              {channels.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={channelIds.includes(c.id)}
                    onChange={(e) =>
                      setChannelIds((ids) =>
                        e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id),
                      )
                    }
                  />
                  {c.name}
                  <span className="text-xs text-muted-text">
                    {KIND_LABEL[kindOf(c)]}
                    {c.enabled ? '' : ' · off'}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-text">No alert channels yet.</p>
          )}
          <Link
            to="/automation"
            search={{ tab: 'alerts' }}
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Add a channel
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <FormField label="Send">
              <NativeSelect
                value={notifyOn}
                onChange={(e) => setNotifyOn(e.target.value as NotifyOn)}
                className="w-auto"
              >
                <option value="state-change">
                  Once when it starts failing, and when it passes again
                </option>
                <option value="every-failure">After every failed run</option>
              </NativeSelect>
            </FormField>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            after
            <Input
              type="number"
              min={1}
              max={10}
              aria-label="Failed runs in a row before alerting"
              aria-invalid={numbers.afterFailures === null ? true : undefined}
              value={afterFailures}
              onChange={(e) => setAfterFailures(e.target.value)}
              className="w-16"
            />
            failed runs in a row
          </p>
          <p className="text-xs text-muted-text">Runs you start with Run now never send alerts.</p>
        </Section>

        <Section legend="Keep">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            The newest
            <Input
              type="number"
              min={1}
              max={500}
              aria-label="Runs to keep"
              aria-invalid={numbers.keepRuns === null ? true : undefined}
              value={keepRuns}
              onChange={(e) => setKeepRuns(e.target.value)}
              className="w-20"
            />
            runs, and failed runs for
            <Input
              type="number"
              min={0}
              max={365}
              aria-label="Days to keep failed runs"
              aria-invalid={numbers.keepFailedDays === null ? true : undefined}
              value={keepFailedDays}
              onChange={(e) => setKeepFailedDays(e.target.value)}
              className="w-20"
            />
            days
          </p>
          <p className="text-xs text-muted-text">
            Older runs from this schedule are removed. Runs started by hand aren't affected.
          </p>
        </Section>

        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link to="/automation">Cancel</Link>
          </Button>
          <Button type="submit" disabled={!canSave}>
            {save.isPending ? 'Saving…' : 'Save schedule'}
          </Button>
        </div>
      </form>

      <NextRuns preview={preview} zone={timezone} zoneOk={zoneOk} />

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>{`Run this schedule on ${env?.name ?? 'production'}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {env?.name ?? 'This environment'} is protected. {name.trim() || 'This schedule'} will
            run {target ? `${KIND_WORD[kind].toLowerCase()} ${target.name}` : 'its test'} there (
            {whenWords(cron)}, {timezone}), with nobody watching.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => save.mutate(true)}>
              {`Save for ${env?.name ?? 'production'}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function NextRuns({ preview, zone, zoneOk }: { preview: Preview; zone: string; zoneOk: boolean }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="h-fit rounded-lg border border-border bg-surface p-4 lg:sticky lg:top-4"
    >
      <h2 id={id} className="text-sm font-semibold">
        Next 5 runs
      </h2>
      {zoneOk ? <p className="mt-0.5 text-xs text-muted-text">{`In ${zone}`}</p> : null}
      {preview.valid === true ? (
        <ol className="mt-3 grid gap-1.5 font-mono text-xs">
          {preview.next.map((iso) => (
            <li key={iso}>{formatInZone(iso, zone)}</li>
          ))}
        </ol>
      ) : preview.valid === false || !zoneOk ? (
        <p className="mt-3 text-sm text-muted-text">
          {zoneOk
            ? 'No runs to show. Fix the cron expression to see them.'
            : 'No runs to show. Pick a time zone to see them.'}
        </p>
      ) : (
        <p className="mt-3 text-sm text-muted-text" aria-live="polite">
          Working out the next runs…
        </p>
      )}
    </section>
  );
}

function Section({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3 rounded-lg border border-border p-4">
      <legend className="px-1 text-sm font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

function Radio({
  name,
  checked,
  onChange,
  label,
  note,
  mono = false,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  note?: string;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <input
        id={id}
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="mt-0.5 size-4 accent-primary"
        {...(note ? { 'aria-describedby': `${id}-note` } : {})}
      />
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-text">
          {label}
        </label>
        {note ? (
          <p id={`${id}-note`} className={cn('text-xs text-muted-text', mono && 'font-mono')}>
            {note}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  name,
  label,
  value,
  options,
  onChange,
}: {
  name: string;
  label: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex w-fit rounded-md border border-border p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o.id}
          className={cn(
            'cursor-pointer rounded-sm px-3 py-1 text-sm has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
            value === o.id ? 'bg-surface-hover text-text' : 'text-muted-text hover:text-text',
          )}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={value === o.id}
            onChange={() => onChange(o.id)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}
