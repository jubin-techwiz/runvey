import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { scheduleQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { usePageSubject } from '@/app-shell/ai-panel-state.tsx';
import { ScheduleDetail } from '@/automation/schedules/ScheduleDetail.tsx';
import { ScheduleFormPage } from '@/automation/schedules/SchedulePage.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';

// ?edit shows the form in place of the detail; alert links point at the plain path.
export const Route = createFileRoute('/automation/schedules/$scheduleId')({
  validateSearch: (search: Record<string, unknown>): { edit?: true } =>
    search.edit === true || search.edit === 'true' || search.edit === 1 ? { edit: true } : {},
  loader: ({ context, params }) =>
    context.queryClient.prefetchQuery(scheduleQuery(getCurrentWorkspace(), params.scheduleId)),
  component: ScheduleRoute,
});

function ScheduleRoute() {
  const { scheduleId } = Route.useParams();
  const { edit } = Route.useSearch();
  const { data, isPending, isError, refetch } = useQuery(
    scheduleQuery(useCurrentWorkspaceId(), scheduleId),
  );
  usePageSubject(data ? { kind: 'schedule', id: data.id, label: data.name } : null);
  if (isPending) return <PageSkeleton />;
  if (isError)
    return (
      <ErrorState
        title="Couldn't load this schedule"
        body="It may have been deleted. Check that the server is running, then try again."
        onRetry={() => void refetch()}
      />
    );
  return edit ? (
    <ScheduleFormPage key={data.updatedAt} schedule={data} />
  ) : (
    <ScheduleDetail schedule={data} />
  );
}
