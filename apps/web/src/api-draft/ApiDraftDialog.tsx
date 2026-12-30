import {
  type ApiDraft,
  ApiDraft as ApiDraftSchema,
  type PreviewRunResult,
  Workflow,
} from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';
import { useReducer, useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { Button } from '@/ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/dialog.tsx';
import { Input } from '@/ui/input.tsx';
import { CallEditor } from './CallEditor.tsx';
import { CallList } from './CallList.tsx';
import {
  dependencyWarnings,
  draftForServer,
  hostTrustWarnings,
  initDraft,
  reduceDraft,
  selectedCalls,
} from './draft-state.ts';
import { HostsPanel } from './HostsPanel.tsx';
import { PreviewBar } from './PreviewBar.tsx';
import { SecretsPanel } from './SecretsPanel.tsx';

// Where the calls come from: a stopped recording, a stored run of a browser step (bodies were
// cut, so reduced quality), or a run made now to capture them in full (already confirmed).
export type DraftSource =
  | { kind: 'recording'; recordingId: string }
  | { kind: 'run'; runId: string; stepIndex: number }
  | {
      kind: 'capture';
      workflowId: string;
      environmentId: string | null;
      confirmProduction: boolean;
    };

function loadDraft(source: DraftSource, workspaceId: string | null, signal: AbortSignal) {
  const opts = { schema: ApiDraftSchema, workspaceId, signal };
  switch (source.kind) {
    case 'recording':
      return api('POST', `/recordings/${encodeURIComponent(source.recordingId)}/api-draft`, {
        ...opts,
        body: {},
      });
    case 'run':
      return api('POST', '/api-drafts/from-run', {
        ...opts,
        body: { runId: source.runId, stepIndex: source.stepIndex },
      });
    case 'capture':
      return api('POST', '/api-drafts/capture-run', {
        ...opts,
        body: {
          workflowId: source.workflowId,
          environmentId: source.environmentId,
          confirmedRun: true,
          ...(source.confirmProduction ? { confirmProduction: true } : {}),
        },
      });
  }
}

// The API workflow made from a browser flow: the calls behind it, to review, try and create.
export function ApiDraftDialog({
  source,
  workspaceId,
  onOpenChange,
}: {
  source: DraftSource | null;
  workspaceId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const draft = useQuery({
    queryKey: ['api-draft', workspaceId, source],
    queryFn: ({ signal }) => loadDraft(source as DraftSource, workspaceId, signal),
    enabled: source !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
  return (
    <Dialog open={source !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        <DialogTitle>API workflow from a browser flow</DialogTitle>
        <DialogDescription>
          The API calls the page made, as a workflow that calls them directly. Nothing is saved
          until you create it.
        </DialogDescription>
        {draft.isPending ? (
          <p className="text-sm text-muted-text">
            {source?.kind === 'capture'
              ? 'Running the workflow to capture its calls…'
              : 'Collecting the calls…'}
          </p>
        ) : draft.isError ? (
          <FormAlert message={formErrorMessage(draft.error)} />
        ) : (
          <DraftEditor
            draft={draft.data}
            workspaceId={workspaceId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DraftEditor({
  draft,
  workspaceId,
  onDone,
}: {
  draft: ApiDraft;
  workspaceId: string | null;
  onDone: () => void;
}) {
  const [state, dispatch] = useReducer(reduceDraft, draft, initDraft);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => draft.calls.find((c) => c.include)?.id ?? null,
  );
  // Typed for a preview only: never part of the draft.
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PreviewRunResult | null>(null);
  const [name, setName] = useState(`API calls from ${draft.sourceName ?? 'a browser flow'}`);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const environment = useCurrentEnvironment();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const forServer = draftForServer(state);
  const dependency = dependencyWarnings(state);
  const warnings = [
    ...draft.warnings.filter((w) => w.code !== 'missing-provider' && w.code !== 'host-not-trusted'),
    ...dependency,
    ...hostTrustWarnings(state, environment),
  ];
  const warned = new Set(dependency.flatMap((w) => w.callIds ?? []));
  const results = new Map((preview?.results ?? []).map((r) => [r.callId, r]));
  const selected = state.calls.find((c) => c.id === selectedId) ?? null;
  const kept = selectedCalls(state).length;

  const create = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const workflow = await api('POST', '/api-drafts/create', {
        schema: Workflow,
        body: { draft: forServer, name: name.trim() },
        workspaceId,
      });
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      toast(`Created ${workflow.name}`);
      onDone();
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

  return (
    <div className="grid gap-4">
      {warnings.length > 0 ? (
        <ul aria-label="Draft warnings" aria-live="polite" className="grid gap-1">
          {warnings.map((w, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: warnings are recomputed each render
              key={i}
              className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm"
            >
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <HostsPanel
          hosts={draft.hosts}
          selected={state.hostsSelected}
          onSelect={(origin, keep) => dispatch({ type: 'selectHost', origin, selected: keep })}
        />
        {state.dirty ? (
          <Button variant="ghost" size="sm" onClick={() => dispatch({ type: 'reset' })}>
            <RotateCcw aria-hidden="true" />
            Start over
          </Button>
        ) : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <CallList
          calls={state.calls}
          selectedId={selectedId}
          warned={warned}
          results={results}
          onSelect={setSelectedId}
          onToggle={(id) => dispatch({ type: 'toggle', id })}
          onRestore={(id) => dispatch({ type: 'restore', id })}
          onMove={(id, to) => dispatch({ type: 'move', id, to })}
        />
        {selected ? (
          <CallEditor
            key={selected.id}
            call={selected}
            onChange={(patch) => dispatch({ type: 'edit', id: selected.id, patch })}
            onRemove={() => {
              dispatch({ type: 'remove', id: selected.id });
              setSelectedId(null);
            }}
          />
        ) : (
          <p className="text-sm text-muted-text">Pick a call to see and edit what it sends.</p>
        )}
      </div>
      <SecretsPanel
        variables={forServer.variables}
        values={values}
        onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))}
      />
      <PreviewBar
        draft={forServer}
        values={values}
        environment={environment}
        workspaceId={workspaceId}
        result={preview}
        onResult={setPreview}
      />
      <div className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
        <div className="min-w-64 flex-1">
          <FormField label="Workflow name">
            <Input value={name} onChange={(e) => setName(e.currentTarget.value)} />
          </FormField>
        </div>
        <Button disabled={busy || kept === 0 || !name.trim()} onClick={() => void create()}>
          Create workflow
        </Button>
      </div>
      <FormAlert message={failure} />
    </div>
  );
}
