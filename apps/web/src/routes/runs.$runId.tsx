import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { runQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { RunStatus } from '@/runs/status.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

// One run. The full run detail (steps, live progress) replaces this in a later task.
export const Route = createFileRoute('/runs/$runId')({ component: RunPage });

function RunPage() {
  const { runId } = Route.useParams();
  const run = useQuery(runQuery(useCurrentWorkspaceId(), runId));
  useDocumentTitle(run.data ? `${run.data.refName} #${run.data.runNumber}` : 'Run');
  if (run.isPending) return <Skeleton className="mx-6 my-5 h-48" />;
  if (run.isError)
    return (
      <ErrorState
        title="Couldn't load this run"
        body={formErrorMessage(run.error)}
        onRetry={() => void run.refetch()}
      />
    );
  return (
    <header className="border-b border-border px-6 py-4">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
        <Link to="/runs" className="hover:underline">
          Runs
        </Link>
        <ChevronRight aria-hidden="true" className="size-3" />
        <span>#{run.data.runNumber}</span>
      </nav>
      <h1 className="mt-1 text-lg font-semibold">{run.data.refName}</h1>
      <RunStatus status={run.data.status} />
    </header>
  );
}
