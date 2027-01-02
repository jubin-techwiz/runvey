import { Workflow } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Braces, List, MousePointerClick, Network, Plus, Route, Shuffle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import {
  apisQuery,
  runQuery,
  runsQuery,
  testQuery,
  testsQuery,
  useCurrentWorkspace,
  useEnvironments,
  workflowVersionsQuery,
} from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { formatDuration, formatWhen } from '@/lib/format.ts';
import { displayUrl, type Pair } from '@/requests/request-draft.ts';
import { attemptText, RunBar } from '@/runs/RunBar.tsx';
import type { ShownStatus } from '@/runs/status.tsx';
import { useRunStream } from '@/runs/use-run-stream.ts';
import { EditorHeader, RunsOfTest, tagsOf, useRunner } from '@/tests/editor-parts.tsx';
import { plural } from '@/tests/kind.ts';
import { PICKER_SIZE, type TestRef, usePickerTests, useTestNames } from '@/tests/test-picker.ts';
import { Button } from '@/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { ChangedElsewhereDialog } from './ChangedElsewhereDialog.tsx';
import { WorkflowCanvas } from './canvas/WorkflowCanvas.tsx';
import { HistoryTab } from './history/HistoryTab.tsx';
import { StepInspector } from './StepInspector.tsx';
import { StepList, type StepState } from './StepList.tsx';
import {
  draftFromStep,
  newStep,
  type StepDraft,
  type StepType,
  stepFromDraft,
  stepsProblem,
} from './step-draft.ts';

type Settings = { name: string; description: string; tags: string; environmentId: string };
const settingsOf = (w: Workflow): Settings => ({
  name: w.name,
  description: w.description,
  tags: w.tags.join(', '),
  environmentId: w.environmentId ?? '',
});

const changesOf = (s: Settings, variables: Pair[], steps: StepDraft[]) => ({
  name: s.name,
  description: s.description,
  tags: tagsOf(s.tags),
  environmentId: s.environmentId || null,
  variables: variables.filter((v) => v.name.trim()).map((v) => ({ ...v, name: v.name.trim() })),
  steps: steps.map(stepFromDraft),
});

const ENDPOINT_PAGE = 1000;

export type WorkflowView = 'list' | 'canvas';

// A workflow in the List or Canvas view: its steps on the left, the selected step on the right,
// and the run bar while it runs. Both views edit the same steps.
export function WorkflowEditor({
  workflow,
  view = 'list',
  onView,
  focusStep,
}: {
  workflow: Workflow;
  view?: WorkflowView;
  onView?: (view: WorkflowView) => void;
  // A step to select, from a link to it.
  focusStep?: string;
}) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const queryClient = useQueryClient();
  const environments = useEnvironments();
  const selectedEnvironment = useCurrentEnvironment();
  const [saved, setSaved] = useState(workflow);
  const [steps, setSteps] = useState(() => workflow.steps.map(draftFromStep));
  const [settings, setSettings] = useState(() => settingsOf(workflow));
  const [variables, setVariables] = useState<Pair[]>(() =>
    workflow.variables.map((v) => ({ ...v })),
  );
  const [selectedId, setSelectedId] = useState<string | null>(workflow.steps[0]?.id ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the link's step only.
  useEffect(() => {
    if (focusStep && workflow.steps.some((s) => s.id === focusStep)) setSelectedId(focusStep);
  }, [focusStep]);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('steps');
  const [failure, setFailure] = useState<string | null>(null);
  // The newer copy someone else saved, while the "Changed elsewhere" dialog is open.
  const [conflict, setConflict] = useState<Workflow | null>(null);
  useDocumentTitle(saved.name);

  const workflows = useQuery(testsQuery(workspaceId, { kind: 'workflow', pageSize: PICKER_SIZE }));
  const endpoints = useQuery(apisQuery(workspaceId, { limit: ENDPOINT_PAGE }));
  const runs = useQuery(runsQuery(workspaceId, { refId: workflow.id, pageSize: 20 }));

  const changes = changesOf(settings, variables, steps);
  const dirty =
    JSON.stringify(changes) !==
    JSON.stringify(changesOf(settingsOf(saved), saved.variables, saved.steps.map(draftFromStep)));
  const environment = settings.environmentId
    ? (environments.data?.environments.find((e) => e.id === settings.environmentId) ?? null)
    : selectedEnvironment;

  // Shows another copy of the workflow (restored, or someone else's), dropping unsaved edits.
  const reset = (next: Workflow) => {
    setSaved(next);
    setSteps(next.steps.map(draftFromStep));
    setSettings(settingsOf(next));
    setVariables(next.variables.map((v) => ({ ...v })));
    setSelectedId((id) => (next.steps.some((s) => s.id === id) ? id : (next.steps[0]?.id ?? null)));
    setFailure(null);
    queryClient.setQueryData(testQuery(workspaceId, 'workflow', workflow.id).queryKey, next);
    void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
    void queryClient.invalidateQueries({
      queryKey: workflowVersionsQuery(workspaceId, workflow.id).queryKey,
    });
  };

  // Overwrite saves without the copy's updatedAt, so a newer save elsewhere doesn't stop it.
  const save = async (opts: { overwrite?: boolean } = {}): Promise<boolean> => {
    const problem = stepsProblem(steps);
    if (problem) {
      setFailure(problem);
      return false;
    }
    setSaving(true);
    setFailure(null);
    try {
      const next = await api('PATCH', `/workflows/${encodeURIComponent(workflow.id)}`, {
        schema: Workflow,
        body: opts.overwrite ? changes : { ...changes, expectedUpdatedAt: saved.updatedAt },
        workspaceId,
      });
      setSaved(next);
      queryClient.setQueryData(testQuery(workspaceId, 'workflow', workflow.id).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      // A save is a new version; History shows it at once.
      void queryClient.invalidateQueries({
        queryKey: workflowVersionsQuery(workspaceId, workflow.id).queryKey,
      });
      return true;
    } catch (err) {
      if (isApiError(err) && err.status === 412) {
        try {
          setConflict(
            await api('GET', `/workflows/${encodeURIComponent(workflow.id)}`, {
              schema: Workflow,
              workspaceId,
            }),
          );
          return false;
        } catch {
          // Fall through to the save's own message.
        }
      }
      setFailure(formErrorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const runner = useRunner({
    kind: 'workflow',
    id: workflow.id,
    canWrite,
    dirty,
    save,
    environment,
    firstRequest: () => {
      const first = steps.find((s) => s.enabled && s.type === 'api');
      return first?.type === 'api'
        ? { method: first.request.method, url: displayUrl(first.request, environment?.baseUrl) }
        : { method: '', url: saved.name };
    },
  });
  const stream = useRunStream(runner.runId);

  // Statuses come from the live run while there is one, else from the last finished run.
  const lastRunId = runs.data?.runs[0]?.id ?? null;
  const lastRun = useQuery({
    ...runQuery(workspaceId, lastRunId ?? ''),
    enabled: lastRunId !== null && runner.runId === null,
  });
  const stateOf = (i: number): StepState => {
    if (runner.runId) {
      const live = stream.steps.get(String(i));
      const progress = stream.progress.get(String(i));
      if (live === undefined)
        return { status: stream.run && !stream.done ? 'queued' : null, note: null };
      if (typeof live === 'string')
        return { status: live, note: progress ? attemptText(progress) : null };
      return { status: live.status, note: formatDuration(live.durationMs) };
    }
    const id = steps[i]?.id;
    const past = lastRun.data?.steps.find((s) => s.stepId === id);
    if (!past) return { status: null, note: null };
    const status: ShownStatus = past.disabled ? 'off' : past.status;
    return { status, note: formatDuration(past.durationMs) };
  };

  // Nested workflows past the first page are looked up one by one, so they keep their names.
  const listed = new Map((workflows.data?.tests ?? []).map((t) => [t.id, t.name]));
  const elsewhere: TestRef[] = workflows.isSuccess
    ? [
        ...new Set(
          steps.flatMap((s) =>
            s.type === 'workflow' && s.workflowId && !listed.has(s.workflowId)
              ? [s.workflowId]
              : [],
          ),
        ),
      ].map((id) => ({ kind: 'workflow', id }))
    : [];
  const fetched = useTestNames(workspaceId, elsewhere, workflows.isSuccess);
  const names = new Map(listed);
  for (const [id, name] of fetched) if (name) names.set(id, name);
  const picker = usePickerTests(workspaceId, 'workflow');
  const selectedIndex = steps.findIndex((s) => s.id === selectedId);
  const selected = steps[selectedIndex];
  const current = selected?.type === 'workflow' ? selected.workflowId : '';
  const currentName = current ? names.get(current) : undefined;
  const pickable = [
    ...(current && currentName && !picker.tests.some((t) => t.id === current)
      ? [{ id: current, name: currentName }]
      : []),
    ...picker.tests.filter((t) => t.id !== workflow.id).map((t) => ({ id: t.id, name: t.name })),
  ];
  const add = (type: StepType) => {
    const step = newStep(type, { hasBaseUrl: Boolean(environment?.baseUrl) });
    setSteps([...steps, step]);
    setSelectedId(step.id);
  };
  const on = steps.filter((s) => s.enabled).length;

  const addMenu = canWrite ? (
    <div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <Plus aria-hidden="true" />
            Add step
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label="Add step">
          <DropdownMenuItem onSelect={() => add('api')}>
            <Braces aria-hidden="true" />
            API request
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => add('transform')}>
            <Shuffle aria-hidden="true" />
            Transform
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => add('workflow')}>
            <Route aria-hidden="true" />
            Run a workflow
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => add('browser')}>
            <MousePointerClick aria-hidden="true" />
            Browser
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ) : null;
  const inspector = selected ? (
    <StepInspector
      key={selected.id}
      step={selected}
      index={selectedIndex}
      onChange={(next) => setSteps(steps.map((s) => (s.id === next.id ? next : s)))}
      onRemove={() => {
        setSteps(steps.filter((s) => s.id !== selected.id));
        setSelectedId(null);
      }}
      workflows={pickable}
      findWorkflow={picker.find}
      onFindWorkflow={picker.setFind}
      endpoints={endpoints.data?.apis ?? []}
      lastRun={
        (runner.runId
          ? (() => {
              const live = stream.steps.get(String(selectedIndex));
              return typeof live === 'object' ? live : undefined;
            })()
          : lastRun.data?.steps.find((s) => s.stepId === selected.id)) ?? null
      }
      readOnly={!canWrite}
    />
  ) : (
    <p className="text-sm text-muted-text">Select a step to edit it.</p>
  );

  return (
    <>
      <EditorHeader
        name={saved.name}
        meta={
          <>
            <span>Workflow</span>
            <span>
              · {plural(steps.length, 'step')}
              {on < steps.length ? ` · ${on} on` : ''}
            </span>
            {saved.lastChange?.by ? (
              <span>
                · Last changed by {saved.lastChange.by} · {formatWhen(saved.lastChange.at)}
              </span>
            ) : null}
          </>
        }
        extra={
          <fieldset className="flex rounded-md border border-border">
            <legend className="sr-only">View</legend>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={view === 'list'}
              className={view === 'list' ? 'bg-surface-hover' : undefined}
              onClick={() => onView?.('list')}
            >
              <List aria-hidden="true" />
              List
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={view === 'canvas'}
              className={view === 'canvas' ? 'bg-surface-hover' : undefined}
              onClick={() => onView?.('canvas')}
            >
              <Network aria-hidden="true" />
              Canvas
            </Button>
          </fieldset>
        }
        canWrite={canWrite}
        dirty={dirty}
        saving={saving}
        running={runner.running}
        onSave={() => void save()}
        onRun={runner.run}
        {...(settings.environmentId && environments.isPending
          ? {}
          : {
              runOn: {
                environment,
                source: settings.environmentId ? 'item' : environment ? 'selected' : 'none',
                kind: 'workflow',
                onSettings: () => setTab('settings'),
                target: { id: saved.id, version: saved.updatedAt },
              },
            })}
      />
      <div className="grid gap-3 px-6 py-4">
        <FormAlert message={failure ?? runner.failure} />
        {runner.runId ? (
          <RunBar
            runId={runner.runId}
            stream={stream}
            mayBrowse={steps.some(
              (s) => s.enabled && (s.type === 'browser' || s.type === 'workflow'),
            )}
          />
        ) : null}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Workflow sections">
            <TabsTrigger value="steps">Steps</TabsTrigger>
            <TabsTrigger value="runs">
              Runs{runs.data && runs.data.total > 0 ? ` ${runs.data.total}` : ''}
            </TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="steps" className="pt-4">
            {view === 'canvas' ? (
              <div className="grid gap-3">
                <p className="text-sm text-muted-text">
                  Draw a line from one box to another to set the order, or use a box's menu.
                </p>
                <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
                  <div className="grid content-start gap-3">
                    <WorkflowCanvas
                      workflowId={workflow.id}
                      steps={steps}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onChange={setSteps}
                      stateOf={stateOf}
                      workflowName={(id) => names.get(id)}
                      readOnly={!canWrite}
                    />
                    {addMenu}
                  </div>
                  <aside aria-label="Step inspector" className="min-w-0">
                    {inspector}
                  </aside>
                </div>
              </div>
            ) : (
              <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="grid content-start gap-3">
                  <StepList
                    steps={steps}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                    onChange={setSteps}
                    stateOf={stateOf}
                    workflowName={(id) => names.get(id)}
                    readOnly={!canWrite}
                  />
                  {addMenu}
                </div>
                {inspector}
              </div>
            )}
          </TabsContent>
          <TabsContent value="runs" className="pt-4">
            <RunsOfTest runs={runs.data?.runs ?? []} pending={runs.isPending} />
          </TabsContent>
          <TabsContent value="history" className="pt-4">
            <HistoryTab
              workflow={saved}
              workspaceId={workspaceId}
              canWrite={canWrite}
              onRestored={reset}
            />
          </TabsContent>
          <TabsContent value="settings" className="pt-4">
            <fieldset disabled={!canWrite} className="grid max-w-xl gap-4">
              <FormField label="Name">
                <Input
                  value={settings.name}
                  onChange={(e) => setSettings({ ...settings, name: e.currentTarget.value })}
                />
              </FormField>
              <FormField label="Description">
                <Textarea
                  rows={3}
                  value={settings.description}
                  onChange={(e) => setSettings({ ...settings, description: e.currentTarget.value })}
                />
              </FormField>
              <FormField label="Tags" hint="Separate tags with commas.">
                <Input
                  value={settings.tags}
                  onChange={(e) => setSettings({ ...settings, tags: e.currentTarget.value })}
                />
              </FormField>
              <FormField
                label="Environment"
                hint="Runs use this environment instead of the one selected in the top bar."
              >
                <NativeSelect
                  value={settings.environmentId}
                  onChange={(e) =>
                    setSettings({ ...settings, environmentId: e.currentTarget.value })
                  }
                >
                  <option value="">The one selected in the top bar</option>
                  {(environments.data?.environments ?? []).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.protected ? `${e.name} (production)` : e.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <div className="grid gap-2">
                <h2 className="text-sm font-medium">Variables</h2>
                <p className="text-xs text-muted-text">
                  Defaults for this workflow. They win over the environment's; values set at run
                  time and extracts win over them.
                </p>
                {variables.map((v, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
                  <div key={i} className="flex gap-2">
                    <Input
                      aria-label={`Variable ${i + 1} name`}
                      className="font-mono"
                      value={v.name}
                      onChange={(e) =>
                        setVariables(
                          variables.map((x, j) =>
                            j === i ? { ...x, name: e.currentTarget.value } : x,
                          ),
                        )
                      }
                    />
                    <Input
                      aria-label={`Variable ${i + 1} value`}
                      className="font-mono"
                      value={v.value}
                      onChange={(e) =>
                        setVariables(
                          variables.map((x, j) =>
                            j === i ? { ...x, value: e.currentTarget.value } : x,
                          ),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove variable ${i + 1}`}
                      onClick={() => setVariables(variables.filter((_, j) => j !== i))}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setVariables([...variables, { name: '', value: '' }])}
                  >
                    <Plus aria-hidden="true" />
                    Add variable
                  </Button>
                </div>
              </div>
            </fieldset>
          </TabsContent>
        </Tabs>
      </div>
      {runner.dialog}
      <ChangedElsewhereDialog
        latest={conflict}
        editingVersion={saved.version}
        onCancel={() => setConflict(null)}
        onReload={() => {
          if (conflict) reset(conflict);
          setConflict(null);
        }}
        onOverwrite={() => {
          setConflict(null);
          void save({ overwrite: true });
        }}
      />
    </>
  );
}
