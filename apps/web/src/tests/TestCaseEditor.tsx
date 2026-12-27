import { type RunSummary, TestCase, type UpdateTestCaseRequest } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Play, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
import { formatAgo, formatDuration } from '@/lib/format.ts';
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
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { startRun } from '@/runs/start-run.ts';
import { RunStatus } from '@/runs/status.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { RunResultPanel } from './RunResultPanel.tsx';

type Settings = { name: string; description: string; tags: string; environmentId: string };

const settingsOf = (t: TestCase): Settings => ({
  name: t.name,
  description: t.description,
  tags: t.tags.join(', '),
  environmentId: t.environmentId ?? '',
});

const tagsOf = (text: string) => [...new Set(text.split(',').map((t) => t.trim()))].filter(Boolean);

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
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [asking, setAsking] = useState<((yes: boolean) => void) | null>(null);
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

  // One run at a time: the button and the shortcut both go through here.
  const inFlight = useRef(false);
  const run = async () => {
    if (inFlight.current || !canWrite) return;
    inFlight.current = true;
    setRunning(true);
    setFailure(null);
    try {
      if (dirty && !(await save())) return;
      const id = await startRun(
        { kind: 'test-case', id: test.id },
        {
          workspaceId,
          likelyProtected: environment?.protected ?? false,
          confirm: () => new Promise<boolean>((resolve) => setAsking(() => resolve)),
        },
      );
      if (id) {
        setRunId(id);
        void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      inFlight.current = false;
      setRunning(false);
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  // ⌘/Ctrl+Enter runs from anywhere on the page, inputs included.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey) return;
      e.preventDefault();
      void runRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const answer = (yes: boolean) => {
    asking?.(yes);
    setAsking(null);
  };

  const lastRunId = runId ?? runs.data?.runs[0]?.id ?? null;

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
            <Link to="/tests" className="hover:underline">
              Tests
            </Link>
            <ChevronRight aria-hidden="true" className="size-3" />
            <span className="truncate">{saved.name}</span>
          </nav>
          <h1 className="mt-1 truncate text-lg font-semibold">{saved.name}</h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-text">
            <span>Test case</span>
            {saved.apiId ? <FromEndpoint apiId={saved.apiId} /> : null}
          </p>
        </div>
        {canWrite ? (
          <div className="flex gap-2">
            <Button variant="outline" disabled={!dirty || saving} onClick={() => void save()}>
              <Save aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <Button disabled={running} onClick={() => void run()}>
              <Play aria-hidden="true" />
              {running ? 'Running…' : 'Run'}
              <Kbd className="ml-1 hidden sm:inline-flex" aria-hidden="true">
                ⌘↵
              </Kbd>
            </Button>
          </div>
        ) : null}
      </header>

      <div className="px-6 py-4">
        <FormAlert message={failure} />
        <Tabs defaultValue="steps" className="mt-2">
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
                  <AssertionsEditor value={assertions} onChange={setAssertions} />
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

      <RunConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && answer(false)}
        environment={environment}
        method={request.method}
        url={displayUrl(request, environment?.baseUrl)}
        onConfirm={() => answer(true)}
      />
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

function RunsOfTest({ runs, pending }: { runs: RunSummary[]; pending: boolean }) {
  if (pending) return null;
  if (runs.length === 0) return <p className="text-sm text-muted-text">No runs yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table aria-label="Runs of this test" className="w-full text-left text-sm">
        <thead className="bg-surface text-xs text-muted-text">
          <tr className="border-b border-border">
            <th scope="col" className="px-4 py-2 font-medium">
              Run
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Environment
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Started
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Duration
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr
              key={r.id}
              className="border-b border-border last:border-0 hover:bg-surface-hover/50"
            >
              <td className="px-4 py-2">
                <Link
                  to="/runs/$runId"
                  params={{ runId: r.id }}
                  className="font-mono hover:underline"
                >
                  #{r.runNumber}
                </Link>
              </td>
              <td className="px-4 py-2">
                <RunStatus status={r.status} />
              </td>
              <td className="px-4 py-2">{r.environment?.name ?? 'None'}</td>
              <td className="px-4 py-2 text-muted-text">{formatAgo(r.startedAt ?? r.createdAt)}</td>
              <td className="px-4 py-2 text-right text-muted-text">
                {r.durationMs !== null ? formatDuration(r.durationMs) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
