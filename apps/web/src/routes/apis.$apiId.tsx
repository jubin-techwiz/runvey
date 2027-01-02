import { type ApiSource, CreatedTests, type ReimportPreview } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { Braces, ChevronRight, FileQuestion, Play, RefreshCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api, getCurrentWorkspace } from '@/api/client.ts';
import {
  apiQuery,
  apisQuery,
  sourcesQuery,
  useCurrentWorkspace,
  useCurrentWorkspaceId,
  useSources,
} from '@/api/queries.ts';
import { importedMessage } from '@/apis/ApisList.tsx';
import { ChangesReview, changeCount } from '@/apis/ChangesReview.tsx';
import { EndpointInspector } from '@/apis/EndpointInspector.tsx';
import { EndpointTable } from '@/apis/EndpointTable.tsx';
import { ReimportDialog, requestPreview } from '@/apis/ReimportDialog.tsx';
import { TestsUsing } from '@/apis/TestsUsing.tsx';
import { TryPanel } from '@/apis/TryPanel.tsx';
import { usePageSubject } from '@/app-shell/ai-panel-state.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { formatDateTime } from '@/settings/format.ts';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';

const TABS = ['endpoints', 'try', 'changes', 'tests'] as const;
type Tab = (typeof TABS)[number];
type DetailSearch = { tab?: Tab | undefined; endpoint?: string | undefined };

// One API's endpoints are loaded whole (up to the API's page limit) and filtered on the page.
const ENDPOINT_PAGE = 1000;
const endpointsQuery = (workspaceId: string | null, sourceId: string) =>
  apisQuery(workspaceId, { sourceId, limit: ENDPOINT_PAGE });

export const Route = createFileRoute('/apis/$apiId')({
  validateSearch: (search: Record<string, unknown>): DetailSearch => ({
    ...(TABS.includes(search.tab as Tab) ? { tab: search.tab as Tab } : {}),
    ...(typeof search.endpoint === 'string' ? { endpoint: search.endpoint } : {}),
  }),
  loader: ({ context, params }) => {
    const workspaceId = getCurrentWorkspace();
    return Promise.all([
      context.queryClient.prefetchQuery(sourcesQuery(workspaceId)),
      context.queryClient.prefetchQuery(endpointsQuery(workspaceId, params.apiId)),
    ]);
  },
  component: ApiDetailPage,
});

function ApiDetailPage() {
  const { apiId } = Route.useParams();
  const sources = useSources();
  if (sources.isPending) return <Skeleton className="mx-6 my-5 h-64" />;
  if (sources.isError)
    return (
      <ErrorState
        title="Couldn't load this API"
        body={formErrorMessage(sources.error)}
        onRetry={() => void sources.refetch()}
      />
    );
  const source = sources.data.sources.find((s) => s.id === apiId);
  if (!source) return <ApiNotFound />;
  return <ApiDetail key={source.id} source={source} />;
}

function ApiNotFound() {
  useDocumentTitle('API not found');
  return (
    <section className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <FileQuestion className="mb-4 size-8 text-muted-text" aria-hidden="true" />
      <h1 className="text-lg font-semibold">API not found</h1>
      <p className="mt-2 text-sm text-muted-text">
        It may have been deleted, or it belongs to another workspace.
      </p>
      <Button asChild className="mt-6">
        <Link to="/apis">Go to APIs</Link>
      </Button>
    </section>
  );
}

function ApiDetail({ source }: { source: ApiSource }) {
  useDocumentTitle(source.name);
  const { tab: asked = 'endpoints', endpoint: endpointId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const queryClient = useQueryClient();
  const workspaceId = useCurrentWorkspaceId();
  const workspace = useCurrentWorkspace();
  const canWrite = workspace?.role !== 'viewer';
  // Viewers cannot send requests, so a link to Try opens the endpoints.
  const tab: Tab = asked === 'try' && !canWrite ? 'endpoints' : asked;
  const environment = useCurrentEnvironment();
  const endpoints = useQuery(endpointsQuery(workspaceId, source.id));
  const selected = useQuery({
    ...apiQuery(workspaceId, endpointId ?? ''),
    enabled: endpointId !== undefined && tab === 'try',
  });
  const [preview, setPreview] = useState<ReimportPreview | null>(null);
  const [reimportOpen, setReimportOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const go = (search: DetailSearch) => void navigate({ search });
  // One test case from this endpoint, checking for status 200, opened at once.
  const createTest = async (endpoint: { id: string; method: string; path: string }) => {
    setFailure(null);
    try {
      const { tests } = await api('POST', '/tests/from-apis', {
        schema: CreatedTests,
        body: { apiIds: [endpoint.id] },
        workspaceId,
      });
      const first = tests[0];
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      toast(`Created a test from ${endpoint.method} ${endpoint.path}`);
      if (first)
        await navigate({
          to: '/tests/$testId',
          params: { testId: first.id },
          search: { kind: first.kind },
        });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };
  const showPreview = (p: ReimportPreview) => {
    setPreview(p);
    go({ tab: 'changes' });
  };

  // A URL API is fetched again from its address; a file or pasted one needs the new version.
  const reimport = async () => {
    setFailure(null);
    if (source.origin !== 'url') return setReimportOpen(true);
    setComparing(true);
    try {
      showPreview(await requestPreview(workspaceId, source, {}));
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setComparing(false);
    }
  };

  const baseUrl = environment?.baseUrl || source.detectedBaseUrl;
  const baseFrom = environment?.baseUrl ? `from ${environment.name}` : 'from the definition';
  const summaryOf = (id: string | undefined) => endpoints.data?.apis.find((a) => a.id === id);
  const inspected = tab === 'endpoints' ? summaryOf(endpointId) : undefined;
  const chosen = summaryOf(endpointId);
  usePageSubject(
    chosen
      ? {
          kind: 'api',
          id: chosen.id,
          label: `${chosen.method} ${chosen.path}`,
          operationId: chosen.operationId ?? `${chosen.method} ${chosen.path}`,
        }
      : null,
  );

  let endpointBody: ReactNode;
  if (endpoints.isPending) endpointBody = <Skeleton className="h-64 w-full" />;
  else if (endpoints.isError)
    endpointBody = (
      <ErrorState
        title="Couldn't load the endpoints"
        body={formErrorMessage(endpoints.error)}
        onRetry={() => void endpoints.refetch()}
      />
    );
  else if (endpoints.data.apis.length === 0)
    endpointBody = (
      <EmptyState
        icon={Braces}
        title="No endpoints"
        body="This definition has no operations Runvey can use. Re-import it once it has some."
      />
    );
  else
    endpointBody = (
      <div className="flex flex-col items-start gap-5 lg:flex-row">
        <div className="w-full min-w-0 flex-1">
          <EndpointTable
            endpoints={endpoints.data.apis}
            total={endpoints.data.total}
            activeId={inspected?.id}
            onOpen={(id) => go({ tab: 'endpoints', endpoint: id })}
          />
        </div>
        {inspected ? (
          <EndpointInspector
            key={inspected.id}
            id={inspected.id}
            label={`${inspected.method} ${inspected.path}`}
            onClose={() => go({ tab: 'endpoints' })}
            onTry={canWrite ? () => go({ tab: 'try', endpoint: inspected.id }) : undefined}
            onCreateTest={canWrite ? () => void createTest(inspected) : undefined}
            baseUrl={baseUrl}
          />
        ) : null}
      </div>
    );

  return (
    <>
      <header className="grid gap-3 border-b px-6 py-5">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-text">
          <Link to="/apis" className="hover:text-text hover:underline">
            APIs
          </Link>
          <ChevronRight className="size-3.5" aria-hidden="true" />
          <span aria-current="page" className="text-text">
            {source.name}
          </span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{source.name}</h1>
            <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-muted-text">
              <span>{source.specVersion}</span>
              <span aria-hidden="true">·</span>
              <span>
                {source.apiCount} {source.apiCount === 1 ? 'endpoint' : 'endpoints'}
              </span>
              <span aria-hidden="true">·</span>
              <span>Imported {formatDateTime(source.importedAt)}</span>
              {baseUrl ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Base URL <code className="font-mono text-text">{baseUrl}</code>{' '}
                    <span>{baseFrom}</span>
                  </span>
                </>
              ) : null}
            </p>
          </div>
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={comparing} onClick={() => void reimport()}>
                <RefreshCw aria-hidden="true" />
                {comparing ? 'Comparing…' : 'Re-import'}
              </Button>
              <Button onClick={() => go({ tab: 'try', endpoint: endpointId })}>
                <Play aria-hidden="true" />
                Try an endpoint
              </Button>
            </div>
          ) : null}
        </div>
        <FormAlert message={failure} />
      </header>

      <Tabs
        value={tab}
        onValueChange={(v) => go({ tab: v as Tab, endpoint: endpointId })}
        className="px-6 py-4"
      >
        <TabsList aria-label={`${source.name} sections`}>
          <TabsTrigger value="endpoints">Endpoints</TabsTrigger>
          {canWrite ? <TabsTrigger value="try">Try</TabsTrigger> : null}
          <TabsTrigger value="changes">
            Changes
            {preview && !preview.changes.unchanged ? (
              <span className="rounded-full bg-surface-hover px-1.5 text-xs">
                {changeCount(preview)}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="tests">Tests using it</TabsTrigger>
        </TabsList>
        <TabsContent value="endpoints" className="pt-4">
          {endpointBody}
        </TabsContent>
        <TabsContent value="try" className="pt-4">
          {!canWrite ? null : endpointId && selected.isPending ? (
            <Skeleton className="h-48 w-full" />
          ) : (
            <TryPanel
              key={`${endpointId ?? 'none'}:${environment?.id ?? 'none'}`}
              endpoint={selected.data ?? null}
              environment={environment}
            />
          )}
        </TabsContent>
        <TabsContent value="tests" className="pt-4">
          <TestsUsing
            endpoints={endpoints.data?.apis ?? []}
            endpointId={endpointId}
            onEndpoint={(id) => go({ tab: 'tests', endpoint: id })}
          />
        </TabsContent>
        <TabsContent value="changes" className="pt-4">
          <ChangesReview
            // A new comparison starts with no error from the last one.
            key={preview?.previewId ?? 'none'}
            source={source}
            preview={preview}
            onReimport={() => void reimport()}
            onDiscard={() => {
              setPreview(null);
              go({ tab: 'endpoints' });
            }}
            onApplied={(result) => {
              setPreview(null);
              toast(
                `Applied changes. ${importedMessage(result.apiCount)}.`.replace('Imported', 'Now'),
              );
              void queryClient.invalidateQueries({ queryKey: ['apis'] });
              void queryClient.invalidateQueries({ queryKey: ['api'] });
              void queryClient.invalidateQueries({ queryKey: ['api-tags'] });
              void queryClient.invalidateQueries({ queryKey: sourcesQuery(workspaceId).queryKey });
              go({ tab: 'endpoints' });
            }}
          />
        </TabsContent>
      </Tabs>
      {source.origin !== 'url' ? (
        <ReimportDialog
          source={source}
          open={reimportOpen}
          onOpenChange={setReimportOpen}
          onPreview={showPreview}
        />
      ) : null}
    </>
  );
}
