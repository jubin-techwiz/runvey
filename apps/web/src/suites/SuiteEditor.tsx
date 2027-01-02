import { Suite, type SuiteMember } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { runsQuery, testQuery, testsQuery, useCurrentWorkspace } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { EnvironmentCheckFor } from '@/environments/EnvironmentGaps.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { RunBar } from '@/runs/RunBar.tsx';
import { RunStatus } from '@/runs/status.tsx';
import { useRunStream } from '@/runs/use-run-stream.ts';
import { EditorHeader, RunsOfTest, useRunner } from '@/tests/editor-parts.tsx';
import { kindIcon, kindLabel, plural } from '@/tests/kind.ts';
import { PICKER_SIZE, usePickerTests, useTestNames } from '@/tests/test-picker.ts';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';

const keyOf = (m: SuiteMember) => `${m.kind}:${m.id}`;

// A suite: test cases and workflows that run one after another, every one of them, in order.
export function SuiteEditor({ suite }: { suite: Suite }) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const queryClient = useQueryClient();
  const environment = useCurrentEnvironment();
  const [saved, setSaved] = useState(suite);
  const [members, setMembers] = useState<SuiteMember[]>(suite.members);
  const [name, setName] = useState(suite.name);
  const [description, setDescription] = useState(suite.description);
  const [adding, setAdding] = useState('');
  // Names of tests added from a search, which the first page of tests may not hold.
  const [added, setAdded] = useState<ReadonlyMap<string, string>>(new Map());
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useDocumentTitle(saved.name);

  const tests = useQuery(testsQuery(workspaceId, { pageSize: PICKER_SIZE }));
  const runs = useQuery(runsQuery(workspaceId, { refId: suite.id, pageSize: 20 }));
  const byId = new Map((tests.data?.tests ?? []).map((t) => [t.id, t]));
  const picker = usePickerTests(workspaceId);
  const elsewhere = tests.isSuccess
    ? members.filter((m) => !byId.has(m.id) && !added.has(m.id))
    : [];
  const fetched = useTestNames(workspaceId, elsewhere, tests.isSuccess);
  const nameOf = (id: string) =>
    byId.get(id)?.name ?? added.get(id) ?? (tests.isSuccess ? fetched.get(id) : undefined);
  const changes = { name, description, members };
  const dirty =
    JSON.stringify(changes) !==
    JSON.stringify({ name: saved.name, description: saved.description, members: saved.members });

  const save = async (): Promise<boolean> => {
    setSaving(true);
    setFailure(null);
    try {
      const next = await api('PATCH', `/suites/${encodeURIComponent(suite.id)}`, {
        schema: Suite,
        body: { ...changes, expectedUpdatedAt: saved.updatedAt },
        workspaceId,
      });
      setSaved(next);
      queryClient.setQueryData(testQuery(workspaceId, 'suite', suite.id).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      return true;
    } catch (err) {
      setFailure(formErrorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const runner = useRunner({
    kind: 'suite',
    id: suite.id,
    canWrite,
    dirty,
    save,
    environment,
    firstRequest: () => ({ method: '', url: `${saved.name} (${plural(members.length, 'test')})` }),
  });
  const stream = useRunStream(runner.runId);

  const inSuite = new Set(members.map(keyOf));
  const options = picker.tests.filter(
    (t) => t.kind !== 'suite' && !inSuite.has(`${t.kind}:${t.id}`),
  );
  const move = (from: number, to: number) => {
    const next = [...members];
    const [m] = next.splice(from, 1);
    if (m) next.splice(to, 0, m);
    setMembers(next);
  };
  const add = () => {
    const [kind, id] = adding.split(':');
    if ((kind === 'test-case' || kind === 'workflow') && id) {
      setMembers([...members, { kind, id }]);
      const name = picker.tests.find((t) => t.id === id)?.name;
      if (name) setAdded(new Map(added).set(id, name));
      setAdding('');
    }
  };

  return (
    <>
      <EditorHeader
        name={saved.name}
        meta={
          <>
            <span>Suite</span>
            <span>· {plural(members.length, 'test')}, run in order</span>
          </>
        }
        canWrite={canWrite}
        dirty={dirty}
        saving={saving}
        running={runner.running}
        onSave={() => void save()}
        onRun={runner.run}
        runOn={{
          environment,
          source: environment ? 'selected' : 'none',
          kind: 'suite',
          onSettings: () => {},
        }}
      />
      <div className="grid gap-3 px-6 py-4">
        <FormAlert message={failure ?? runner.failure} />
        <p className="text-sm text-muted-text">
          Every member runs on the suite's environment; a member's own environment doesn't apply.
        </p>
        <EnvironmentCheckFor
          environment={environment}
          target={{ kind: 'suite', id: suite.id }}
          version={saved.updatedAt}
          panel
        />
        {runner.runId ? <RunBar runId={runner.runId} stream={stream} /> : null}
        <Tabs defaultValue="members">
          <TabsList aria-label="Suite sections">
            <TabsTrigger value="members">Members</TabsTrigger>
            <TabsTrigger value="runs">
              Runs{runs.data && runs.data.total > 0 ? ` ${runs.data.total}` : ''}
            </TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="members" className="grid max-w-3xl gap-3 pt-4">
            {members.length === 0 ? (
              <p className="text-sm text-muted-text">
                No tests yet. Add test cases and workflows; every one runs, in this order.
              </p>
            ) : null}
            <ol aria-label="Members" className="grid gap-1">
              {members.map((m, i) => {
                const test = byId.get(m.id);
                const name = nameOf(m.id);
                const label = name ?? (name === undefined ? 'Loading…' : 'A deleted test');
                const Icon = kindIcon(m.kind);
                const live = stream.children.get(m.id);
                const status = live?.status ?? (runner.runId ? null : test?.lastRun?.status);
                return (
                  <li
                    key={keyOf(m)}
                    data-member-name={label}
                    className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <span className="w-5 text-right font-mono text-xs text-muted-text">
                      {i + 1}
                    </span>
                    <Icon aria-hidden="true" className="size-4 text-muted-text" />
                    <div className="grid min-w-0 flex-1">
                      {name ? (
                        <Link
                          to="/tests/$testId"
                          params={{ testId: m.id }}
                          search={{ kind: m.kind }}
                          className="truncate font-medium hover:underline"
                        >
                          {label}
                        </Link>
                      ) : (
                        <span className="text-muted-text">{label}</span>
                      )}
                      <span className="text-xs text-muted-text">
                        {kindLabel(m.kind)}
                        {test ? ` · ${test.detail}` : ''}
                      </span>
                    </div>
                    {status ? <RunStatus status={status} /> : null}
                    {canWrite ? (
                      <span className="flex items-center">
                        <button
                          type="button"
                          aria-label={`Move ${label} up`}
                          disabled={i === 0}
                          onClick={() => move(i, i - 1)}
                          className="inline-flex size-6 items-center justify-center rounded-sm text-muted-text hover:text-text disabled:opacity-30"
                        >
                          <ArrowUp aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${label} down`}
                          disabled={i === members.length - 1}
                          onClick={() => move(i, i + 1)}
                          className="inline-flex size-6 items-center justify-center rounded-sm text-muted-text hover:text-text disabled:opacity-30"
                        >
                          <ArrowDown aria-hidden="true" className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${label}`}
                          onClick={() => setMembers(members.filter((_, j) => j !== i))}
                          className="inline-flex size-6 items-center justify-center rounded-sm text-muted-text hover:text-text"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {canWrite ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="search"
                  aria-label="Find a test"
                  placeholder="Find a test"
                  className="w-48"
                  value={picker.find}
                  onChange={(e) => picker.setFind(e.currentTarget.value)}
                />
                <NativeSelect
                  aria-label="Add a test"
                  className="w-72"
                  value={adding}
                  onChange={(e) => setAdding(e.currentTarget.value)}
                >
                  <option value="">Choose a test case or workflow</option>
                  {options.map((t) => (
                    <option key={t.id} value={`${t.kind}:${t.id}`}>
                      {t.name} ({kindLabel(t.kind).toLowerCase()})
                    </option>
                  ))}
                </NativeSelect>
                <Button variant="outline" disabled={!adding} onClick={add}>
                  <Plus aria-hidden="true" />
                  Add
                </Button>
              </div>
            ) : null}
          </TabsContent>
          <TabsContent value="runs" className="pt-4">
            <RunsOfTest runs={runs.data?.runs ?? []} pending={runs.isPending} />
          </TabsContent>
          <TabsContent value="settings" className="pt-4">
            <fieldset disabled={!canWrite} className="grid max-w-xl gap-4">
              <FormField label="Name">
                <Input value={name} onChange={(e) => setName(e.currentTarget.value)} />
              </FormField>
              <FormField label="Description">
                <Textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                />
              </FormField>
            </fieldset>
          </TabsContent>
        </Tabs>
      </div>
      {runner.dialog}
    </>
  );
}
