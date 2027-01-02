import type { RunSummary, TestKind } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Play, Save } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EnvironmentCheckFor } from '@/environments/EnvironmentGaps.tsx';
import { formatAgo, formatDuration } from '@/lib/format.ts';
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { startRun } from '@/runs/start-run.ts';
import { RunStatus } from '@/runs/status.tsx';
import { Button } from '@/ui/button.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { type EnvironmentSource, runLine, sourceLabel } from './run-line.ts';

// The top of every test editor: breadcrumb, name, what it is, and Save and Run for writers.
export function EditorHeader({
  name,
  meta,
  extra,
  canWrite,
  dirty,
  saving,
  running,
  onSave,
  onRun,
  runOn,
}: {
  name: string;
  meta: ReactNode;
  extra?: ReactNode;
  canWrite: boolean;
  dirty: boolean;
  saving: boolean;
  running: boolean;
  onSave: () => void;
  onRun: () => void;
  // Where Run sends the test and why; onSettings opens the Settings tab where its own is set.
  runOn?: {
    environment: { id: string; name: string } | null;
    source: EnvironmentSource;
    kind: TestKind;
    onSettings: () => void;
    // The saved test, checked for what the environment lacks (version refetches after a save).
    target?: { id: string; version: string };
  };
}) {
  const lineId = useId();
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-4">
      <div className="min-w-0">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
          <Link to="/tests" className="hover:underline">
            Tests
          </Link>
          <ChevronRight aria-hidden="true" className="size-3" />
          <span className="truncate">{name}</span>
        </nav>
        <h1 className="mt-1 truncate text-lg font-semibold">{name}</h1>
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-text">{meta}</p>
      </div>
      <div className="grid justify-items-end gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {extra}
          {canWrite ? (
            <>
              <Button variant="outline" disabled={!dirty || saving} onClick={onSave}>
                <Save aria-hidden="true" />
                {saving ? 'Saving…' : 'Save'}
              </Button>
              <Button
                disabled={running}
                onClick={onRun}
                {...(runOn ? { 'aria-describedby': lineId } : {})}
              >
                <Play aria-hidden="true" />
                {running ? 'Running…' : 'Run'}
                <Kbd className="ml-1 hidden sm:inline-flex" aria-hidden="true">
                  ⌘↵
                </Kbd>
              </Button>
            </>
          ) : null}
        </div>
        {canWrite && runOn ? <RunOn id={lineId} {...runOn} /> : null}
      </div>
    </header>
  );
}

// "Runs on Staging · set on this workflow": the test's own environment opens Settings, where it
// can be changed or cleared.
function RunOn({
  id,
  environment,
  source,
  kind,
  onSettings,
  target,
}: NonNullable<Parameters<typeof EditorHeader>[0]['runOn']> & { id: string }) {
  const own = source === 'item';
  // A deleted own environment is refused at run time; there is nothing to check.
  const checked = own && !environment ? undefined : source === 'none' ? null : environment;
  const settings = (label: string) => (
    <button
      type="button"
      className="cursor-pointer font-medium text-text underline underline-offset-2"
      onClick={onSettings}
    >
      {label}
    </button>
  );
  return (
    <div className="grid justify-items-end gap-1 text-right">
      <p id={id} className="text-xs text-muted-text">
        {own && !environment ? (
          <>
            {runLine(environment, source, kind)} · {settings('choose another')}
          </>
        ) : environment && source !== 'none' ? (
          <>
            Runs on <strong className="font-semibold text-text">{environment.name}</strong> ·{' '}
            {own ? settings(sourceLabel(source, kind)) : sourceLabel(source, kind)}
          </>
        ) : (
          runLine(null, 'none', kind)
        )}
      </p>
      {target && checked !== undefined ? (
        <EnvironmentCheckFor
          environment={checked}
          target={{ kind, id: target.id }}
          version={target.version}
        />
      ) : null}
    </div>
  );
}

type Confirming = {
  environment: { name: string } | null;
  method: string;
  url: string;
  answer: (yes: boolean) => void;
};

// Save-if-needed, then start one run at a time; ⌘/Ctrl+Enter does the same from anywhere on the
// page. Production is confirmed first, naming the environment, method and URL.
export function useRunner({
  kind,
  id,
  canWrite,
  dirty,
  save,
  environment,
  firstRequest,
}: {
  kind: TestKind;
  id: string;
  canWrite: boolean;
  dirty: boolean;
  save: () => Promise<boolean>;
  environment: { name: string; protected: boolean } | null;
  // What the first request will be, for the production confirmation.
  firstRequest: () => { method: string; url: string };
}) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const inFlight = useRef(false);

  const run = async () => {
    if (inFlight.current || !canWrite) return;
    inFlight.current = true;
    setRunning(true);
    setFailure(null);
    try {
      if (dirty && !(await save())) return;
      const next = await startRun(
        { kind, id },
        {
          workspaceId,
          likelyProtected: environment?.protected ?? false,
          confirm: () =>
            new Promise<boolean>((answer) =>
              setConfirming({ environment, ...firstRequest(), answer }),
            ),
        },
      );
      if (next) {
        setRunId(next);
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
    confirming?.answer(yes);
    setConfirming(null);
  };

  const dialog = (
    <RunConfirmDialog
      open={confirming !== null}
      onOpenChange={(open) => !open && answer(false)}
      environment={confirming?.environment ?? null}
      method={confirming?.method ?? ''}
      url={confirming?.url ?? ''}
      onConfirm={() => answer(true)}
    />
  );

  return { run: () => void run(), running, runId, failure, dialog };
}

export function RunsOfTest({ runs, pending }: { runs: RunSummary[]; pending: boolean }) {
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

export const tagsOf = (text: string) =>
  [...new Set(text.split(',').map((t) => t.trim()))].filter(Boolean);
