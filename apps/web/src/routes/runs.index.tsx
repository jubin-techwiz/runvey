import { RunStatus, RunTriggerType, TestKind } from '@runvey/contracts';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { runsQuery } from '@/api/queries.ts';
import { RunsList, type RunsSearch, runFilters } from '@/runs/RunsList.tsx';

const SORTS = ['when', 'name', 'status', 'duration'] as const;

// Filters, sorting and the page live in the URL, so a view of the runs can be shared.
export const Route = createFileRoute('/runs/')({
  validateSearch: (search: Record<string, unknown>): RunsSearch => {
    const page = Number(search.page);
    const statuses =
      typeof search.status === 'string'
        ? search.status.split(',').filter((s) => RunStatus.safeParse(s).success)
        : [];
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    const out: RunsSearch = {};
    if (TestKind.safeParse(search.kind).success) out.kind = search.kind as TestKind;
    if (statuses.length) out.status = statuses.join(',');
    if (str(search.environmentId)) out.environmentId = str(search.environmentId);
    if (RunTriggerType.safeParse(search.trigger).success)
      out.trigger = search.trigger as RunTriggerType;
    if (str(search.q)) out.q = str(search.q);
    if (Number.isInteger(page) && page > 1) out.page = page;
    if (SORTS.includes(search.sort as never)) out.sort = search.sort as RunsSearch['sort'];
    if (search.order === 'asc') out.order = 'asc';
    return out;
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    context.queryClient.prefetchQuery(runsQuery(getCurrentWorkspace(), runFilters(deps))),
  component: RunsPage,
});

function RunsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RunsList search={search} onSearch={(next) => void navigate({ search: next, replace: true })} />
  );
}
