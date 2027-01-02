import {
  OkResponse,
  type Recording,
  RecordingReview,
  SavedRecordingSecrets,
  Workflow,
} from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { useReducer, useState } from 'react';
import { api } from '@/api/client.ts';
import { useEnvironments } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { cn } from '@/lib/utils.ts';
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { startRun } from '@/runs/start-run.ts';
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
import { ActionsStage } from './ActionsStage.tsx';
import { AssertionsStage } from './AssertionsStage.tsx';
import { ExtractsStage } from './ExtractsStage.tsx';
import { NameStage } from './NameStage.tsx';
import {
  buildWorkflow,
  initReview,
  type ReviewState,
  reviewReducer,
  STAGES,
  secretsToSave,
  stageProblem,
  startWebApp,
} from './review-state.ts';
import { SaveStage } from './SaveStage.tsx';
import { VariablesStage } from './VariablesStage.tsx';

// Reviewing a stopped recording before it becomes a workflow: six stages, each with Back, Next
// and Discard. Nothing is saved until Save.
export function ReviewWizard({
  recording,
  workspaceId,
  onDiscarded,
  onApiWorkflow,
}: {
  recording: Recording;
  workspaceId: string | null;
  onDiscarded: () => void;
  onApiWorkflow?: () => void;
}) {
  const review = useQuery({
    queryKey: ['recording-review', workspaceId, recording.id],
    queryFn: ({ signal }) =>
      api('POST', `/recordings/${encodeURIComponent(recording.id)}/review`, {
        schema: RecordingReview,
        workspaceId,
        signal,
      }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (review.isPending) return <p className="text-sm text-muted-text">Preparing the review…</p>;
  if (review.isError) return <FormAlert message={formErrorMessage(review.error)} />;
  return (
    <Wizard
      initial={initReview(review.data, recording.startUrl, recording.environmentId)}
      recording={recording}
      workspaceId={workspaceId}
      onDiscarded={onDiscarded}
      onApiWorkflow={onApiWorkflow}
    />
  );
}

function Wizard({
  initial,
  recording,
  workspaceId,
  onDiscarded,
  onApiWorkflow,
}: {
  initial: ReviewState;
  recording: Recording;
  workspaceId: string | null;
  onDiscarded: () => void;
  onApiWorkflow: (() => void) | undefined;
}) {
  const [state, dispatch] = useReducer(reviewReducer, initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [asking, setAsking] = useState<((yes: boolean) => void) | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const environments = useEnvironments();
  const environment =
    environments.data?.environments.find((e) => e.id === state.environmentId) ?? null;
  const stage = STAGES[state.stage];
  const problem = stageProblem(state);

  // The recorded passwords go to the environment first, so the new workflow can type them; then
  // the workflow, then the recording (with its typed values) is deleted, best effort.
  const create = async () => {
    const names = secretsToSave(state, environment);
    if (environment && names.length > 0) {
      await api('POST', `/recordings/${encodeURIComponent(recording.id)}/secrets`, {
        schema: SavedRecordingSecrets,
        body: { environmentId: environment.id, names },
        workspaceId,
      });
      void queryClient.invalidateQueries({ queryKey: ['environments', workspaceId] });
    }
    const workflow = await api('POST', '/workflows', {
      schema: Workflow,
      body: buildWorkflow(state, state.environmentId, startWebApp(recording.startUrl, environment)),
      workspaceId,
    });
    void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
    await api('DELETE', `/recordings/${encodeURIComponent(recording.id)}`, {
      schema: OkResponse,
      workspaceId,
    }).catch(() => undefined);
    return workflow;
  };

  const save = async (run: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      const workflow = await create();
      if (!run) {
        await navigate({
          to: '/tests/$testId',
          params: { testId: workflow.id },
          search: { kind: 'workflow' },
        });
        return;
      }
      const runId = await startRun(
        { kind: 'workflow', id: workflow.id },
        {
          workspaceId,
          ...(environment
            ? { environment: { id: environment.id, protected: environment.protected } }
            : {}),
          confirm: () => new Promise<boolean>((answer) => setAsking(() => answer)),
        },
      );
      void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
      if (runId) await navigate({ to: '/runs/$runId', params: { runId } });
      else
        await navigate({
          to: '/tests/$testId',
          params: { testId: workflow.id },
          search: { kind: 'workflow' },
        });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setFailure(null);
    try {
      await api('DELETE', `/recordings/${encodeURIComponent(recording.id)}`, {
        schema: OkResponse,
        workspaceId,
      });
      onDiscarded();
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  return (
    <div className="grid gap-4">
      {state.review.warnings?.length ? (
        <ul aria-label="Review notes" className="grid gap-1">
          {state.review.warnings.map((w) => (
            <li
              key={w}
              className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm"
            >
              {w}
            </li>
          ))}
        </ul>
      ) : null}
      <ol aria-label="Review stages" className="flex flex-wrap gap-1 text-sm">
        {STAGES.map((name, i) => (
          <li
            key={name}
            aria-current={i === state.stage ? 'step' : undefined}
            className={cn(
              'rounded-md px-2 py-1',
              i === state.stage ? 'bg-surface-hover font-medium text-text' : 'text-muted-text',
            )}
          >
            {name}
          </li>
        ))}
      </ol>
      <h2 className="text-base font-semibold">{stage}</h2>

      {stage === 'Name' ? (
        <NameStage state={state} dispatch={dispatch} environmentName={environment?.name ?? null} />
      ) : stage === 'Variables' ? (
        <VariablesStage state={state} dispatch={dispatch} />
      ) : stage === 'Actions' ? (
        <ActionsStage state={state} dispatch={dispatch} />
      ) : stage === 'Extracts' ? (
        <ExtractsStage state={state} dispatch={dispatch} />
      ) : stage === 'Checks' ? (
        <AssertionsStage state={state} dispatch={dispatch} />
      ) : (
        <SaveStage
          state={state}
          dispatch={dispatch}
          environments={environments.data?.environments ?? []}
          startUrl={recording.startUrl}
          recordingId={recording.id}
          workspaceId={workspaceId}
          busy={busy}
          onSave={() => void save(false)}
          onSaveAndRun={() => void save(true)}
          onApiWorkflow={onApiWorkflow}
        />
      )}

      <FormAlert message={failure} />
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button variant="ghost" onClick={() => setDiscarding(true)}>
          <Trash2 aria-hidden="true" />
          Discard
        </Button>
        <span className="ml-auto flex gap-2">
          <Button
            variant="outline"
            disabled={state.stage === 0}
            onClick={() => dispatch({ type: 'back' })}
          >
            <ChevronLeft aria-hidden="true" />
            Back
          </Button>
          {stage !== 'Save' ? (
            <Button
              disabled={problem !== null}
              title={problem ?? undefined}
              onClick={() => dispatch({ type: 'next' })}
            >
              Next
              <ChevronRight aria-hidden="true" />
            </Button>
          ) : null}
        </span>
      </div>

      <AlertDialog open={discarding} onOpenChange={setDiscarding}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard this recording?</AlertDialogTitle>
          <AlertDialogDescription>
            Its captured actions are deleted and nothing is saved. This can't be undone.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-danger-foreground hover:bg-danger/90"
              onClick={() => void discard()}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {asking ? (
        <RunConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              asking(false);
              setAsking(null);
            }
          }}
          environment={{ name: environment?.name ?? 'production' }}
          method=""
          url={state.workflowName}
          onConfirm={() => {
            asking(true);
            setAsking(null);
          }}
        />
      ) : null}
    </div>
  );
}
