import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { FileQuestion } from 'lucide-react';
import { isApiError } from '@/api/client.ts';
import { runQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { RunDetail } from '@/runs/RunDetail.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const Route = createFileRoute('/runs/$runId')({ component: RunPage });

function RunPage() {
  const { runId } = Route.useParams();
  const run = useQuery(runQuery(useCurrentWorkspaceId(), runId));
  if (run.isPending) return <Skeleton className="mx-6 my-5 h-64" />;
  if (run.isError) {
    if (isApiError(run.error) && run.error.status === 404)
      return (
        <EmptyState
          icon={FileQuestion}
          title="Run not found"
          body="It may have been deleted, or it belongs to another workspace. Runvey keeps the newest runs of each workspace."
          action={
            <Button asChild>
              <Link to="/runs">Go to Runs</Link>
            </Button>
          }
        />
      );
    return (
      <ErrorState
        title="Couldn't load this run"
        body={formErrorMessage(run.error)}
        onRetry={() => void run.refetch()}
      />
    );
  }
  return <RunDetail key={run.data.id} run={run.data} />;
}
