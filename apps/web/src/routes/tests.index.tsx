import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { testsQuery } from '@/api/queries.ts';
import { isTestKind } from '@/tests/kind.ts';
import { TestsList, type TestsSearch, testFilters } from '@/tests/TestsList.tsx';

// Filters live in the URL, so a filtered list can be shared and survives a reload.
export const Route = createFileRoute('/tests/')({
  validateSearch: (search: Record<string, unknown>): TestsSearch => {
    const page = Number(search.page);
    return {
      ...(isTestKind(search.kind) ? { kind: search.kind } : {}),
      ...(typeof search.q === 'string' && search.q ? { q: search.q } : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    };
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    context.queryClient.prefetchQuery(testsQuery(getCurrentWorkspace(), testFilters(deps))),
  component: TestsPage,
});

function TestsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <TestsList
      search={search}
      onSearch={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
