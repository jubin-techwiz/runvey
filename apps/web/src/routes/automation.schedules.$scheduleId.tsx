import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { scheduleQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { ScheduleFormPage } from '@/automation/schedules/SchedulePage.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';

export const Route = createFileRoute('/automation/schedules/$scheduleId')({
  loader: ({ context, params }) =>
    context.queryClient.prefetchQuery(scheduleQuery(getCurrentWorkspace(), params.scheduleId)),
  component: ScheduleRoute,
});

function ScheduleRoute() {
  const { scheduleId } = Route.useParams();
  const { data, isPending, isError, refetch } = useQuery(
    scheduleQuery(useCurrentWorkspaceId(), scheduleId),
  );
  if (isPending) return <PageSkeleton />;
  if (isError)
    return (
      <ErrorState
        title="Couldn't load this schedule"
        body="It may have been deleted. Check that the server is running, then try again."
        onRetry={() => void refetch()}
      />
    );
  return <ScheduleFormPage key={data.id} schedule={data} />;
}
