import { TestCase, type UpdateTestCaseRequest } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import {
  apiQuery,
  runsQuery,
  testQuery,
  useCurrentWorkspace,
  useEnvironments,
  useSources,
} from '@/api/queries.ts';
import { MethodBadge } from '@/apis/MethodBadge.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useDocumentTitle } from '@/lib/document-title.ts';
import {
  type AssertionDraft,
  AssertionsEditor,
  assertionFromDraft,
  draftFromAssertion,
} from '@/requests/AssertionsEditor.tsx';
import { RequestEditor } from '@/requests/RequestEditor.tsx';
import {
  displayUrl,
  draftFromSpec,
  type RequestDraft,
  specFromDraft,
} from '@/requests/request-draft.ts';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { EditorHeader, RunsOfTest, tagsOf, useRunner } from './editor-parts.tsx';
import { RunResultPanel } from './RunResultPanel.tsx';

type Settings = { name: string; description: string; tags: string; environmentId: string };

const settingsOf = (t: TestCase): Settings => ({
  name: t.name,
  description: t.description,
  tags: t.tags.join(', '),
  environmentId: t.environmentId ?? '',
});

function changesOf(
  settings: Settings,
  request: RequestDraft,
  assertions: AssertionDraft[],
): Required<Omit<UpdateTestCaseRequest, 'expectedUpdatedAt' | 'apiId'>> {
  return {
    name: settings.name,
    description: settings.description,
    tags: tagsOf(settings.tags),
    environmentId: settings.environmentId || null,
    request: specFromDraft(request),
    assertions: assertions.map(assertionFromDraft),
  };
}

const RUNS_SHOWN = 20;

// A test case: its request and assertions (Steps), its runs, and its settings.
export function TestCaseEditor({ test }: { test: TestCase }) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const queryClient = useQueryClient();
  const environments = useEnvironments();
  const selectedEnvironment = useCurrentEnvironment();
  const [saved, setSaved] = useState(test);
  const [request, setRequest] = useState(() => draftFromSpec(test.request));
  const [assertions, setAssertions] = useState(() => test.assertions.map(draftFromAssertion));
  const [settings, setSettings] = useState(() => settingsOf(test));
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('steps');
  const runs = useQuery(runsQuery(workspaceId, { refId: test.id, pageSize: RUNS_SHOWN }));
  useDocumentTitle(saved.name);

  const changes = changesOf(settings, request, assertions);
  const dirty =
    JSON.stringify(changes) !==
    JSON.stringify(
      changesOf(
        settingsOf(saved),
        draftFromSpec(saved.request),
        saved.assertions.map(draftFromAssertion),
      ),
    );
  // The environment the server will pick: this test's own, else the one selected in the top bar.
  const environment = settings.environmentId
    ? (environments.data?.environments.find((e) => e.id === settings.environmentId) ?? null)
    : selectedEnvironment;

  const save = async (): Promise<boolean> => {
    setSaving(true);
    setFailure(null);
    try {
      const next = await api('PATCH', `/test-cases/${encodeURIComponent(test.id)}`, {
        schema: TestCase,
        body: { ...changes, expectedUpdatedAt: saved.updatedAt },
        workspaceId,
      });
      setSaved(next);
      queryClient.setQueryData(testQuery(workspaceId, 'test-case', test.id).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      return true;
    } catch (err) {
      // A stale copy (412) keeps the edits on screen; the message says how to recover.
      setFailure(formErrorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const runner = useRunner({
    kind: 'test-case',
    id: test.id,
    canWrite,
    dirty,
    save,
    environment,
    firstRequest: () => ({
      method: request.method,
      url: displayUrl(request, environment?.baseUrl),
    }),
  });
  const runId = runner.runId;

  const lastRunId = runId ?? runs.data?.runs[0]?.id ?? null;

  return (
    <>
      <EditorHeader
        name={saved.name}
        meta={
          <>
            <span>Test case</span>
            {saved.apiId ? <FromEndpoint apiId={saved.apiId} /> : null}
          </>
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
                kind: 'test-case',
                onSettings: () => setTab('settings'),
                target: { id: saved.id, version: saved.updatedAt },
              },
            })}
      />

      <div className="px-6 py-4">
        <FormAlert message={failure ?? runner.failure} />
        <Tabs value={tab} onValueChange={setTab} className="mt-2">
          <TabsList aria-label="Test case sections">
            <TabsTrigger value="steps">Steps</TabsTrigger>
            <TabsTrigger value="runs">
              Runs{runs.data && runs.data.total > 0 ? ` ${runs.data.total}` : ''}
            </TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="steps" className="pt-4">
            <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <fieldset disabled={!canWrite} className="grid min-w-0 content-start gap-6">
                <section aria-labelledby="tc-request" className="grid gap-3">
                  <h2 id="tc-request" className="text-sm font-semibold">
                    Request
                  </h2>
                  <RequestEditor value={request} onChange={setRequest} />
                </section>
                <section aria-labelledby="tc-assertions" className="grid gap-3">
                  <h2 id="tc-assertions" className="text-sm font-semibold">
                    Assertions <span className="font-normal text-muted-text">All must pass</span>
                  </h2>
                  <AssertionsEditor
                    value={assertions}
                    onChange={setAssertions}
                    // Once the run history is in, so it never flashes "hasn't run yet".
                    suggest={
                      runs.isPending
                        ? undefined
                        : {
                            stepRef: { testId: saved.id, stepId: null },
                            runId: lastRunId,
                            onSendOnce: runner.run,
                          }
                    }
                  />
                </section>
              </fieldset>
              {lastRunId ? (
                <RunResultPanel key={lastRunId} runId={lastRunId} />
              ) : (
                <section
                  aria-label="Last run"
                  className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-text"
                >
                  Not run yet.{canWrite ? ' Run it to see each assertion and the response.' : ''}
                </section>
              )}
            </div>
          </TabsContent>
          <TabsContent value="runs" className="pt-4">
            <RunsOfTest runs={runs.data?.runs ?? []} pending={runs.isPending} />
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
            </fieldset>
          </TabsContent>
        </Tabs>
      </div>

      {runner.dialog}
    </>
  );
}

function FromEndpoint({ apiId }: { apiId: string }) {
  const workspace = useCurrentWorkspace();
  const endpoint = useQuery(apiQuery(workspace?.id ?? null, apiId));
  const sources = useSources();
  if (!endpoint.data) return null;
  const source = sources.data?.sources.find((s) => s.id === endpoint.data.sourceId);
  return (
    <span className="flex items-center gap-1">
      · From {source?.name ?? 'an API'}
      <MethodBadge method={endpoint.data.method} className="ml-1 w-auto" />
      <code className="font-mono text-xs">{endpoint.data.path}</code>
    </span>
  );
}
