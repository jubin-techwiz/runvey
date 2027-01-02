import { OkResponse, type Run } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  MonitorPlay,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { ExplainResult } from '@/ai/proposals/ExplainResult.tsx';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { api } from '@/api/client.ts';
import { testQuery, useCurrentWorkspace, useEnvironments } from '@/api/queries.ts';
import { useAiPanel, usePageSubject } from '@/app-shell/ai-panel-state.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { formatDuration } from '@/lib/format.ts';
import { LiveView } from '@/live/LiveView.tsx';
import { formatDateTime } from '@/settings/format.ts';
import { kindLabel } from '@/tests/kind.ts';
import { isFinal } from '@/tests/RunResultPanel.tsx';
import { sourceLabel } from '@/tests/run-line.ts';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/ui/dialog.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip.tsx';
import { RunConfirmDialog } from './RunConfirmDialog.tsx';
import { RunOrigin } from './RunOrigin.tsx';
import { findItem, firstFailing, RunTimeline, timelineOf } from './RunTimeline.tsx';
import { StepDetail } from './StepDetail.tsx';
import { resumeRun, startRun } from './start-run.ts';
import { RunStatus } from './status.tsx';
import { useRunStream } from './use-run-stream.ts';

type Asking = {
  environment: { name: string };
  method: string;
  url: string;
  answer: (yes: boolean) => void;
};

const countsText = (run: Run) => {
  const c = run.counts;
  return [
    `${c.passed} passed`,
    c.failed ? `${c.failed} failed` : null,
    c.skipped ? `${c.skipped} skipped` : null,
  ]
    .filter(Boolean)
    .join(', ');
};

// Why a run passed or failed: the timeline of its steps, the first failing one open.
export function RunDetail({ run: stored }: { run: Run }) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const environments = useEnvironments();
  const live = !isFinal(stored.status);
  const stream = useRunStream(live ? stored.id : null);
  const summary = stream.run ?? stored;
  const run: Run = { ...stored, ...summary };
  useDocumentTitle(`${run.refName} #${run.runNumber}`);
  usePageSubject({ kind: 'run', id: run.id, label: `Run #${run.runNumber} · ${run.refName}` });
  const failed = run.status === 'failed' || run.status === 'error';
  const explain = useAiAction('explain-failure');
  const aiStatus = useAiStatus();
  // AI can't run here: the click explains why instead (buttons never silently disappear).
  const [explainBlocked, setExplainBlocked] = useState(false);
  // The step to explain: the run's recorded failure, else its first failed step.
  const failedStepIndex =
    run.failure?.stepIndex ??
    stored.steps.find((s) => s.status === 'failed' || s.status === 'error')?.index ??
    0;
  const explainSubject = { runId: run.id, stepIndex: failedStepIndex };
  const startExplain = () => {
    if (aiStatus.data && !aiStatus.data.available) return setExplainBlocked(true);
    setExplainBlocked(false);
    explain.run(explainSubject);
  };
  // "Explain this failure" picked in the ✦ panel.
  const { requested, clearRequest } = useAiPanel();
  // biome-ignore lint/correctness/useExhaustiveDependencies: act once per request.
  useEffect(() => {
    if (requested !== 'explain-failure') return;
    clearRequest();
    if (failed) startExplain();
  }, [requested]);

  const items = timelineOf(stored.steps, live ? stream : null);
  const [picked, setPicked] = useState<string | null>(null);
  const auto = firstFailing(items) ?? items[0] ?? null;
  const selected = (picked ? findItem(items, picked) : null) ?? auto;
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [watching, setWatching] = useState(false);

  // A run that may reach a browser: its workflow has a browser step, or runs another workflow.
  const definition = useQuery({
    ...testQuery(workspaceId, 'workflow', stored.refId),
    enabled: live && stored.kind === 'workflow',
  });
  const mayBrowse =
    stored.steps.some((s) => s.type === 'browser') ||
    (definition.data?.steps.some((s) => s.type === 'browser' || s.type === 'workflow') ?? false);
  const liveUrl =
    live && mayBrowse && workspaceId
      ? `/api/live/runs/${encodeURIComponent(stored.id)}?workspace=${encodeURIComponent(workspaceId)}`
      : null;

  const recorded = run.environment;
  const known = recorded
    ? (environments.data?.environments.find((e) => e.id === recorded.id) ?? null)
    : null;
  const firstRequest = stored.steps.find((s) => s.request)?.request ?? null;

  const rerun = async (environment: { id: string; name: string; protected: boolean } | null) => {
    setFailure(null);
    try {
      const runId = await startRun(
        { kind: run.kind, id: run.refId },
        {
          workspaceId,
          environment: environment
            ? { id: environment.id, protected: environment.protected }
            : null,
          confirm: () =>
            new Promise<boolean>((answer) =>
              setAsking({
                environment: { name: environment?.name ?? 'production' },
                method: firstRequest?.method ?? '',
                url: firstRequest?.url ?? run.refName,
                answer,
              }),
            ),
        },
      );
      if (runId) {
        void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
        await navigate({ to: '/runs/$runId', params: { runId } });
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  // Continuing from the failed step: on the environment the run used, production confirmed first.
  const resume = run.resume;
  const resumeAt = resume?.available ? resume.stepIndex : (run.failure?.stepIndex ?? 0);
  const reasonId = useId();
  const resumeFromFailed = async () => {
    if (!resume?.available) return;
    setFailure(null);
    const at =
      stored.steps.find((s) => s.index === run.failure?.stepIndex)?.request ?? firstRequest;
    try {
      const runId = await resumeRun(run.id, {
        workspaceId,
        protected: recorded?.protected ?? false,
        confirm: () =>
          new Promise<boolean>((answer) =>
            setAsking({
              environment: { name: recorded?.name ?? 'production' },
              method: at?.method ?? '',
              url: at?.url ?? run.refName,
              answer,
            }),
          ),
      });
      if (runId) {
        void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
        await navigate({ to: '/runs/$runId', params: { runId } });
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  // The environment it ran on was deleted: Re-run says so and lets the person pick another.
  const envDeleted = Boolean(recorded && environments.isSuccess && !known);
  const rerunLabel = envDeleted
    ? 'Re-run…'
    : recorded
      ? `Re-run on ${recorded.name}`
      : 'Re-run with no environment';
  const chooseAnother = () => {
    setChosen(envDeleted ? '' : (recorded?.id ?? ''));
    setChoosing(true);
  };
  const onRerun = () => {
    if (envDeleted) return chooseAnother();
    // Until the list is in (or if it failed), go by what the run recorded: production still asks,
    // and an environment deleted since answers with the server's error, never "no environment".
    const target = known ?? recorded;
    void rerun(target ? { id: target.id, name: target.name, protected: target.protected } : null);
  };

  const cancel = async () => {
    setFailure(null);
    try {
      await api('POST', `/runs/${encodeURIComponent(run.id)}/cancel`, {
        schema: OkResponse,
        workspaceId,
      });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  const remove = async () => {
    try {
      await api('DELETE', `/runs/${encodeURIComponent(run.id)}`, {
        schema: OkResponse,
        workspaceId,
      });
      toast(`Deleted run #${run.runNumber}`);
      void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
      await navigate({ to: '/runs' });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  const curl = selected?.step?.curl ?? null;
  const copy = async () => {
    if (!curl) return;
    try {
      await navigator.clipboard.writeText(curl);
      toast('Copied the cURL command');
    } catch {
      setFailure("Couldn't copy. Select the command in the Request tab instead.");
    }
  };

  const where = run.failure
    ? (findItem(items, String(run.failure.stepIndex))?.name ?? run.failure.stepName)
    : null;
  // The step of the run's own workflow that runs a nested one; known only one level down.
  const parentStepId = (path: number[]) =>
    path.length === 2 ? (stored.steps.find((s) => s.index === path[0])?.stepId ?? null) : null;
  const labelOf = (key: string, name: string) => {
    const path = key.split('.').map(Number);
    return path.length === 1
      ? `Step ${(path[0] ?? 0) + 1} · ${name}`
      : `Step ${(path[0] ?? 0) + 1} › ${name}`;
  };
  const facts = [
    recorded ? null : 'No environment',
    run.startedBy ? `by ${run.startedBy.name}` : null,
    run.startedAt ? formatDateTime(run.startedAt) : 'Not started',
    run.durationMs !== null ? formatDuration(run.durationMs) : null,
    run.kind === 'suite' ? null : countsText(run),
  ].filter(Boolean);

  return (
    <>
      <section aria-label="Run summary" className="grid gap-3 border-b border-border px-6 py-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
          <Link to="/runs" className="hover:underline">
            Runs
          </Link>
          <ChevronRight aria-hidden="true" className="size-3" />
          <span>
            {run.refName} #{run.runNumber}
          </span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid gap-1">
            <div className="flex items-center gap-3">
              <RunStatus status={run.status} />
              <h1 className="text-lg font-semibold">
                {run.refName} #{run.runNumber}
              </h1>
            </div>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-text">
              <Link
                to="/tests/$testId"
                params={{ testId: run.refId }}
                search={{ kind: run.kind }}
                className="inline-flex min-h-6 items-center hover:underline"
              >
                {kindLabel(run.kind)}
              </Link>
              {recorded ? (
                <span className="flex items-center gap-1">
                  · {recorded.name}
                  {recorded.protected ? <ProductionChip /> : null}
                  {sourceLabel(run.environmentSource, run.kind)
                    ? ` · ${sourceLabel(run.environmentSource, run.kind)}`
                    : null}
                </span>
              ) : null}
              <span>
                · <RunOrigin run={run} />
              </span>
              <span>· {facts.join(' · ')}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {liveUrl ? (
              <Button
                variant="outline"
                aria-pressed={watching}
                onClick={() => setWatching(!watching)}
              >
                <MonitorPlay aria-hidden="true" />
                {watching ? 'Hide live view' : 'Show live view'}
              </Button>
            ) : null}
            {canWrite && live ? (
              <Button variant="outline" onClick={() => void cancel()}>
                <Square aria-hidden="true" />
                Cancel run
              </Button>
            ) : null}
            {canWrite && !live && resume ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    // Unavailable: muted text that still meets AA, not a faded primary button.
                    variant={resume.available ? 'default' : 'outline'}
                    aria-disabled={!resume.available}
                    aria-describedby={resume.available ? undefined : reasonId}
                    className={resume.available ? undefined : 'cursor-not-allowed text-muted-text'}
                    onClick={(e) => {
                      if (!resume.available) e.preventDefault();
                      else void resumeFromFailed();
                    }}
                  >
                    <History aria-hidden="true" />
                    Re-run from step {resumeAt + 1}
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  {resume.available
                    ? `Starts at step ${resumeAt + 1} with the values earlier steps extracted in this run. Earlier steps are not sent again.`
                    : resume.reason}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {canWrite && !live ? (
              <div className="flex">
                <Button
                  variant={resume ? 'outline' : 'default'}
                  className="rounded-r-none"
                  onClick={onRerun}
                >
                  <RotateCcw aria-hidden="true" />
                  {rerunLabel}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant={resume ? 'outline' : 'default'}
                      size="icon"
                      className="rounded-l-none border-l border-l-background/40"
                      aria-label="More ways to re-run"
                    >
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={chooseAnother}>
                      Re-run on another environment…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : null}
            <Button variant="outline" disabled={!curl} onClick={() => void copy()}>
              <Copy aria-hidden="true" />
              Copy as cURL
            </Button>
            {failed ? (
              <Button variant="outline" onClick={() => startExplain()}>
                <Sparkles aria-hidden="true" />
                Explain this failure
              </Button>
            ) : null}
            {canWrite && !live ? (
              <Button variant="ghost" onClick={() => setDeleting(true)}>
                <Trash2 aria-hidden="true" />
                Delete
              </Button>
            ) : null}
          </div>
        </div>
        {run.resumedFrom ? (
          <p className="flex items-center gap-1.5 text-sm">
            <History aria-hidden="true" className="size-4 text-info" />
            <span>
              Continued from{' '}
              <Link
                to="/runs/$runId"
                params={{ runId: run.resumedFrom.runId }}
                className="underline-offset-2 hover:underline"
              >
                run #{run.resumedFrom.runNumber}
              </Link>{' '}
              at step {run.resumedFrom.stepIndex + 1}
            </span>
          </p>
        ) : null}
        {canWrite && !live && resume && !resume.available ? (
          <p id={reasonId} className="rounded-md border border-warning px-3 py-2 text-sm">
            <strong className="font-semibold">Can't re-run from step {resumeAt + 1}.</strong>{' '}
            <span>{resume.reason}</span>
          </p>
        ) : null}
        {run.failure ? (
          <p className="text-sm">
            {`Failed at Step ${run.failure.stepIndex + 1} › ${where}: ${run.failure.message}`}
          </p>
        ) : null}
        <FormAlert message={failure} />
        {explainBlocked && aiStatus.data ? (
          <AiUnavailable status={aiStatus.data} />
        ) : (
          <ExplainResult
            run={run}
            state={explain}
            onAskAgain={() => explain.run(explainSubject, { fresh: true })}
            onStop={explain.stop}
            canWrite={canWrite}
            onRunAgain={onRerun}
          />
        )}
        {liveUrl && watching ? (
          <div className="max-w-4xl">
            <LiveView url={liveUrl} interactive={false} />
          </div>
        ) : null}
      </section>

      {run.kind === 'suite' ? (
        <SuiteTimeline run={stored} live={live ? stream.children : null} />
      ) : items.length === 0 ? (
        <p className="px-6 py-5 text-sm text-muted-text">
          {live ? 'Waiting for the first step…' : 'This run has no steps.'}
        </p>
      ) : (
        <div className="grid gap-6 px-6 py-5 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
          <RunTimeline items={items} selected={selected?.key ?? null} onSelect={setPicked} />
          {selected?.step ? (
            <StepDetail
              step={selected.step}
              label={labelOf(selected.key, selected.name)}
              browser={{
                run,
                nested:
                  selected.path.length > 1
                    ? {
                        parentStepId: parentStepId(selected.path),
                        parentIndex: selected.path[0] ?? 0,
                      }
                    : null,
                workspaceId,
                canWrite,
                onRunAgain: onRerun,
              }}
            />
          ) : selected ? (
            <section
              aria-label={labelOf(selected.key, selected.name)}
              className="text-sm text-muted-text"
            >
              {selected.status === 'running' ? 'This step is running.' : 'This step did not run.'}
            </section>
          ) : null}
        </div>
      )}

      {asking ? (
        <RunConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              asking.answer(false);
              setAsking(null);
            }
          }}
          environment={asking.environment}
          method={asking.method}
          url={asking.url}
          onConfirm={() => {
            asking.answer(true);
            setAsking(null);
          }}
        />
      ) : null}

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogTitle>Choose an environment</DialogTitle>
          <DialogDescription>
            {envDeleted
              ? `${recorded?.name}, the environment this run used, was deleted. Choose another to run on.`
              : "Choose the environment for this run. The test's own settings don't change."}
          </DialogDescription>
          <FormField label="Environment">
            <NativeSelect value={chosen} onChange={(e) => setChosen(e.currentTarget.value)}>
              <option value="">No environment</option>
              {(environments.data?.environments ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.protected ? `${e.name} (production)` : e.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <DialogFooter>
            <Button variant="outline" onClick={() => setChoosing(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setChoosing(false);
                const env = environments.data?.environments.find((e) => e.id === chosen) ?? null;
                void rerun(env ? { id: env.id, name: env.name, protected: env.protected } : null);
              }}
            >
              Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete run #{run.runNumber}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its steps, requests and responses are removed. This can't be undone.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-danger-foreground hover:bg-danger/90"
              onClick={() => void remove()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SuiteTimeline({
  run,
  live,
}: {
  run: Run;
  live: Map<string, Run['children'][number]> | null;
}) {
  const children = run.children.map((c) => live?.get(c.refId) ?? c);
  for (const c of live?.values() ?? []) if (!children.some((x) => x.id === c.id)) children.push(c);
  if (children.length === 0)
    return <p className="px-6 py-5 text-sm text-muted-text">No tests have run yet.</p>;
  return (
    <ol aria-label="Tests in this suite" className="grid max-w-3xl gap-1 px-6 py-5">
      {children.map((c, i) => (
        <li
          key={c.id}
          className="flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm"
        >
          <span className="w-5 text-right font-mono text-xs text-muted-text">{i + 1}</span>
          <RunStatus status={c.status} iconOnly />
          <Link
            to="/runs/$runId"
            params={{ runId: c.id }}
            className="flex-1 font-medium hover:underline"
          >
            {c.refName} #{c.runNumber}
          </Link>
          {c.failure ? (
            <span className="truncate text-xs text-muted-text">{c.failure.message}</span>
          ) : null}
          <span className="text-xs text-muted-text">
            {c.durationMs !== null ? formatDuration(c.durationMs) : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}
