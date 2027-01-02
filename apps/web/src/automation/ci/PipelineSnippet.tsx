import type { TestKind } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { testsQuery, useCurrentWorkspaceId, useEnvironments } from '@/api/queries.ts';
import { KIND_WORD, noEnvironmentLabel } from '@/automation/schedules/ScheduleList.tsx';
import { FormField } from '@/components/FormField.tsx';
import { EnvironmentCheckFor, useRunEnvironment } from '@/environments/EnvironmentGaps.tsx';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { SNIPPET_KINDS, SNIPPET_LABEL, type SnippetKind, snippet } from './snippets.ts';

// Build the lines a pipeline needs to run something here. Nothing secret is in them.
export function PipelineSnippet() {
  const workspaceId = useCurrentWorkspaceId();
  const tests = useQuery(testsQuery(workspaceId, { pageSize: 100 })).data?.tests ?? [];
  const environments = useEnvironments().data?.environments ?? [];
  const [targetId, setTargetId] = useState('');
  const [environmentId, setEnvironmentId] = useState('');
  const [kind, setKind] = useState<SnippetKind>('shell');
  const [copied, setCopied] = useState(false);
  const target = tests.find((t) => t.id === targetId) ?? tests[0];
  const env = environments.find((e) => e.id === environmentId) ?? null;
  const checkTarget = { kind: target?.kind ?? ('suite' as TestKind), id: target?.id ?? '' };
  const runsOn = useRunEnvironment(checkTarget, environmentId, environments);
  const text = snippet(kind, {
    baseUrl: window.location.origin,
    target: target
      ? { kind: target.kind, name: target.name }
      : { kind: 'suite' as TestKind, name: 'Your suite' },
    environmentName: env?.name ?? null,
  });

  return (
    <section aria-labelledby="pipeline-snippet" className="grid gap-3">
      <h2 id="pipeline-snippet" className="text-base font-semibold">
        Run from your pipeline
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="What to run">
          <NativeSelect value={target?.id ?? ''} onChange={(e) => setTargetId(e.target.value)}>
            {tests.length === 0 ? <option value="">Nothing to run yet</option> : null}
            {tests.map((t) => (
              <option key={t.id} value={t.id}>
                {`${KIND_WORD[t.kind]} · ${t.name}`}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Environment">
          <NativeSelect value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>
            <option value="">{noEnvironmentLabel(target?.kind ?? 'suite')}</option>
            {environments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.protected ? `${e.name} (protected)` : e.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      {target && runsOn !== undefined ? (
        <EnvironmentCheckFor environment={runsOn} target={checkTarget} />
      ) : null}
      <p className="text-sm text-muted-text">
        Add the token to your CI as a secret named{' '}
        <code className="font-mono text-text">RUNVEY_TOKEN</code>. Never paste it into the file.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset className="flex rounded-md border border-border p-0.5">
          <legend className="sr-only">Pipeline</legend>
          {SNIPPET_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setCopied(false);
              }}
              className={cn(
                'rounded-sm px-2.5 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                kind === k ? 'bg-surface-hover text-text' : 'text-muted-text hover:text-text',
              )}
            >
              {SNIPPET_LABEL[k]}
            </button>
          ))}
        </fieldset>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
        >
          {copied ? 'Copied' : 'Copy snippet'}
        </Button>
      </div>
      <figure aria-labelledby="pipeline-snippet-caption">
        <figcaption id="pipeline-snippet-caption" className="sr-only">
          Pipeline snippet
        </figcaption>
        <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs text-text">
          <code>{text}</code>
        </pre>
      </figure>
      <p className="text-xs text-muted-text">
        The script waits for the run, writes JUnit XML that most CI tools show as test results, and
        exits 0 only if every test passed.
      </p>
    </section>
  );
}
