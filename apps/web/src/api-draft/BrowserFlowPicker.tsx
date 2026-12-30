import { Run, RunList } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { testQuery, testsQuery, useEnvironments } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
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
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/dialog.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { ApiDraftDialog, type DraftSource } from './ApiDraftDialog.tsx';

// New test → From a browser flow: pick a workflow with a browser step, then build the draft from
// its latest stored run (bodies were cut) or from a run made now to capture every call in full.
export function BrowserFlowPicker({
  open,
  onOpenChange,
  workspaceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | null;
}) {
  const [source, setSource] = useState<DraftSource | null>(null);
  if (source)
    return (
      <ApiDraftDialog
        source={source}
        workspaceId={workspaceId}
        onOpenChange={(next) => {
          if (next) return;
          setSource(null);
          onOpenChange(false);
        }}
      />
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogTitle>API workflow from a browser flow</DialogTitle>
        <DialogDescription>
          Pick a workflow with a browser step. Runvey turns the API calls its pages made into a
          workflow that calls them directly.
        </DialogDescription>
        {open ? <Picker workspaceId={workspaceId} onSource={setSource} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Picker({
  workspaceId,
  onSource,
}: {
  workspaceId: string | null;
  onSource: (source: DraftSource) => void;
}) {
  const [workflowId, setWorkflowId] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const workflows = useQuery(testsQuery(workspaceId, { kind: 'workflow', pageSize: 100 }));
  const workflow = useQuery({
    ...testQuery(workspaceId, 'workflow', workflowId),
    enabled: workflowId !== '',
  });
  const environments = useEnvironments();
  const selected = useCurrentEnvironment();
  const environment =
    (workflow.data?.environmentId
      ? environments.data?.environments.find((e) => e.id === workflow.data?.environmentId)
      : selected) ?? null;
  const hasBrowser = workflow.data?.steps.some((s) => s.type === 'browser') ?? false;
  const ready = workflow.data !== undefined && hasBrowser && !busy;

  const latest = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const list = await api('GET', '/runs', {
        schema: RunList,
        query: { kind: 'workflow', refId: workflowId, pageSize: 1 },
        workspaceId,
      });
      const last = list.runs[0];
      if (!last) {
        setFailure('It hasn’t run yet. Run it once to capture its calls.');
        return;
      }
      const run = await api('GET', `/runs/${encodeURIComponent(last.id)}`, {
        schema: Run,
        workspaceId,
      });
      const step = run.steps.find((s) => s.type === 'browser' && s.browser);
      if (!step) {
        setFailure('Its latest run has no browser step that ran. Run it once to capture.');
        return;
      }
      onSource({ kind: 'run', runId: run.id, stepIndex: step.index });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const name = workflow.data?.name ?? 'the workflow';
  return (
    <div className="grid gap-4">
      <FormField
        label="Workflow"
        {...(workflow.data && !hasBrowser
          ? { error: 'This workflow has no browser step. Pick another.' }
          : {})}
      >
        <NativeSelect value={workflowId} onChange={(e) => setWorkflowId(e.currentTarget.value)}>
          <option value="">{workflows.isPending ? 'Loading…' : 'Pick a workflow'}</option>
          {(workflows.data?.tests ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormAlert message={failure} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" disabled={!ready} onClick={() => void latest()}>
          Use its latest run
        </Button>
        <Button disabled={!ready} onClick={() => setConfirming(true)}>
          Run it once to capture
        </Button>
      </div>
      <p className="text-xs text-muted-text">
        The latest run is quick but stored bodies were cut at 50 KB. A capture run sees every call
        in full.
      </p>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Run {name} to capture its calls?</AlertDialogTitle>
          <AlertDialogDescription>
            It really runs on {environment?.name ?? 'no environment'}, with its real data
            {environment?.protected ? ', and it is a protected environment' : ''}.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                onSource({
                  kind: 'capture',
                  workflowId,
                  environmentId: environment?.id ?? null,
                  confirmProduction: environment?.protected ?? false,
                })
              }
            >
              Run and capture
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
