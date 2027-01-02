import type { TestKind } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronRight, FileQuestion } from 'lucide-react';
import { isApiError } from '@/api/client.ts';
import { testQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { usePageSubject } from '@/app-shell/ai-panel-state.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { SuiteEditor } from '@/suites/SuiteEditor.tsx';
import { isTestKind, kindLabel } from '@/tests/kind.ts';
import { TestCaseEditor } from '@/tests/TestCaseEditor.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { WorkflowEditor } from '@/workflows/WorkflowEditor.tsx';

// A workflow opens in its List view unless the URL asks for the canvas.
// `step` opens a workflow with that step selected (links from AI review findings).
type TestSearch = { kind: TestKind; view?: 'list' | 'canvas'; step?: string };

// One test of any kind. The kind is in the URL because each kind has its own API path.
export const Route = createFileRoute('/tests/$testId')({
  validateSearch: (search: Record<string, unknown>): TestSearch => ({
    kind: isTestKind(search.kind) ? search.kind : 'test-case',
    ...(search.view === 'canvas' ? { view: 'canvas' as const } : {}),
    ...(typeof search.step === 'string' && search.step ? { step: search.step } : {}),
  }),
  component: TestPage,
});

// The ✦ panel's name for each kind of test.
const SUBJECT_KIND = { 'test-case': 'test', workflow: 'workflow', suite: 'suite' } as const;

function TestPage() {
  const { testId } = Route.useParams();
  const { kind, view, step } = Route.useSearch();
  const navigate = Route.useNavigate();
  const workspaceId = useCurrentWorkspaceId();
  const test = useQuery(testQuery(workspaceId, kind, testId));
  useDocumentTitle(test.data?.name ?? kindLabel(kind));
  usePageSubject(
    test.data
      ? {
          kind: SUBJECT_KIND[kind],
          id: test.data.id,
          label: test.data.name,
          ...('steps' in test.data
            ? { version: test.data.version, stepIds: test.data.steps.map((s) => s.id) }
            : {}),
        }
      : null,
  );

  if (test.isPending) return <Skeleton className="mx-6 my-5 h-48" />;
  if (test.isError) {
    if (isApiError(test.error) && test.error.status === 404)
      return (
        <EmptyState
          icon={FileQuestion}
          title="Test not found"
          body="It may have been deleted, or it belongs to another workspace."
          action={
            <Button asChild>
              <Link to="/tests">Go to Tests</Link>
            </Button>
          }
        />
      );
    return (
      <ErrorState
        title="Couldn't load this test"
        body={formErrorMessage(test.error)}
        onRetry={() => void test.refetch()}
      />
    );
  }
  const data = test.data;
  if ('request' in data) return <TestCaseEditor key={data.id} test={data} />;
  if ('steps' in data)
    return (
      <WorkflowEditor
        key={data.id}
        workflow={data}
        view={view ?? 'list'}
        {...(step ? { focusStep: step } : {})}
        onView={(next) =>
          void navigate({
            search: (s) => ({
              kind: s.kind,
              ...(next === 'canvas' ? { view: next } : {}),
              ...(s.step ? { step: s.step } : {}),
            }),
            replace: true,
          })
        }
      />
    );
  if ('members' in data) return <SuiteEditor key={data.id} suite={data} />;
  return (
    <header className="border-b border-border px-6 py-4">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
        <Link to="/tests" className="hover:underline">
          Tests
        </Link>
        <ChevronRight aria-hidden="true" className="size-3" />
        <span>{kindLabel(kind)}</span>
      </nav>
      <h1 className="mt-1 text-lg font-semibold">{test.data.name}</h1>
    </header>
  );
}
