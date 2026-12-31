import {
  RestoredWorkflow,
  type Workflow,
  type WorkflowChange,
  type WorkflowContent,
} from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { workflowVersionQuery, workflowVersionsQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { formatWhen } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Badge } from '@/ui/badge.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip.tsx';

const VersionDiff = lazy(() => import('./VersionDiff.tsx'));

const HOW: Record<WorkflowChange['via'], string> = {
  created: 'Created',
  edited: 'Edited',
  restored: 'Restored',
};

// Object keys sorted at every level, so two versions compare line by line.
const sortDeep = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]),
    );
  return v;
};
export const contentJson = (c: WorkflowContent) =>
  JSON.stringify(
    sortDeep({
      name: c.name,
      description: c.description,
      tags: c.tags,
      environmentId: c.environmentId,
      variables: c.variables,
      steps: c.steps,
    }),
    null,
    2,
  );

// Every kept version of a workflow, newest first. Picking an older one compares it with the
// current version; restoring it saves it again as a new version, so history only grows.
export function HistoryTab({
  workflow,
  workspaceId,
  canWrite,
  onRestored,
}: {
  workflow: Workflow;
  workspaceId: string | null;
  canWrite: boolean;
  onRestored: (workflow: Workflow) => void;
}) {
  const queryClient = useQueryClient();
  const headingId = useId();
  const versions = useQuery(workflowVersionsQuery(workspaceId, workflow.id));
  const [picked, setPicked] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const list = versions.data?.versions ?? [];
  const selected = picked ?? list[1]?.version ?? list[0]?.version ?? workflow.version;
  const isCurrent = selected === workflow.version;
  const older = useQuery({
    ...workflowVersionQuery(workspaceId, workflow.id, selected),
    enabled: versions.isSuccess && !isCurrent,
  });
  const blocked = isCurrent || !canWrite;

  const restore = async () => {
    setConfirming(false);
    setRestoring(true);
    setFailure(null);
    try {
      const done = await api(
        'POST',
        `/workflows/${encodeURIComponent(workflow.id)}/versions/${selected}/restore`,
        { schema: RestoredWorkflow, body: { expectedUpdatedAt: workflow.updatedAt }, workspaceId },
      );
      onRestored(done.workflow);
      setPicked(null);
      setStatus(
        [
          `Restored version ${selected} as version ${done.workflow.version}. The editor shows it now.`,
          done.notice,
        ]
          .filter(Boolean)
          .join(' '),
      );
      void queryClient.invalidateQueries({
        queryKey: workflowVersionsQuery(workspaceId, workflow.id).queryKey,
      });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setRestoring(false);
    }
  };

  if (versions.isError)
    return (
      <ErrorState
        title="Couldn't load the history"
        body={formErrorMessage(versions.error)}
        onRetry={() => void versions.refetch()}
      />
    );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section aria-labelledby={headingId} className="grid min-w-0 content-start gap-2">
        <h2 id={headingId} className="text-sm font-semibold">
          Versions
        </h2>
        {versions.isPending ? (
          <Skeleton className="h-48" />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table aria-labelledby={headingId} className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted-text">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Version
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Who
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    How
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    What changed
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((v) => (
                  <tr
                    key={v.version}
                    className={cn(
                      'border-t border-border',
                      v.version === selected && 'bg-surface-hover',
                    )}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <button
                        type="button"
                        aria-label={`Version ${v.version}`}
                        aria-pressed={v.version === selected}
                        onClick={() => {
                          setPicked(v.version);
                          setStatus(null);
                        }}
                        className="font-semibold outline-none hover:underline focus-visible:underline"
                      >
                        {v.version}
                      </button>{' '}
                      {v.current ? <Badge variant="outline">current</Badge> : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {v.change ? formatWhen(v.change.at) : '—'}
                    </td>
                    <td className="px-3 py-2">{v.change?.by ?? '—'}</td>
                    <td className="px-3 py-2">
                      <Badge variant="secondary">{HOW[v.change?.via ?? 'created']}</Badge>
                    </td>
                    <td className="px-3 py-2">{v.change?.summary ?? 'Before history was kept'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-text">
          The newest versions are kept (50 unless the server says otherwise), and the current one is
          never removed. Restoring adds a new version, so nothing is lost.
        </p>
      </section>

      <section className="grid min-w-0 content-start gap-3 rounded-lg border border-border bg-surface-raised p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">
            {isCurrent ? `Version ${selected} (current)` : `Version ${selected} ↔ current`}
          </h2>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-disabled={blocked || restoring}
                className={cn(blocked && 'cursor-not-allowed text-muted-text')}
                onClick={(e) => {
                  if (blocked || restoring) e.preventDefault();
                  else setConfirming(true);
                }}
              >
                Restore this version
              </Button>
            </TooltipTrigger>
            {blocked ? (
              <TooltipContent>
                {!canWrite
                  ? "Viewers can't restore versions"
                  : 'This is already the current version'}
              </TooltipContent>
            ) : null}
          </Tooltip>
        </div>
        <FormAlert message={failure} />
        {status ? (
          <p role="status" className="rounded-md border border-success px-3 py-2 text-sm">
            {status}
          </p>
        ) : null}
        {isCurrent ? (
          <p className="text-sm text-muted-text">
            This is the current version. Pick an older one to compare it.
          </p>
        ) : older.isError ? (
          <FormAlert message={formErrorMessage(older.error)} />
        ) : older.data ? (
          <section aria-label="Read-only comparison" className="grid gap-2">
            <Suspense fallback={<Skeleton className="h-64" />}>
              <VersionDiff
                original={contentJson(older.data.content)}
                modified={contentJson(workflow)}
                originalLabel={`Version ${selected}`}
                modifiedLabel={`Current (version ${workflow.version})`}
              />
            </Suspense>
            <p className="text-xs text-muted-text">
              Read-only. Version {selected} is on the left, the current version on the right.
            </p>
          </section>
        ) : (
          <Skeleton className="h-64" />
        )}
      </section>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Restore version {selected}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its steps, variables and settings become version {workflow.version + 1}, the current
            version. Version {workflow.version} stays in history, so you can go back.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void restore()}>
              Restore version {selected}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
