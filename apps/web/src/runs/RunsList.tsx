import {
  RunStatus as RunStatusSchema,
  type RunSummary,
  type RunTriggerType,
  type TestKind,
} from '@runvey/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Play } from 'lucide-react';
import { Fragment, type ReactNode, useRef, useState } from 'react';
import {
  type RunFilters,
  runQuery,
  runsQuery,
  useCurrentWorkspaceId,
  useEnvironments,
} from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { formatDuration } from '@/lib/format.ts';
import { useHotkey } from '@/lib/hotkeys.ts';
import { formatDateTime } from '@/settings/format.ts';
import { kindLabel } from '@/tests/kind.ts';
import { Button } from '@/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { RunOrigin } from './RunOrigin.tsx';
import { RunStatus, statusLabel } from './status.tsx';

export type RunsSearch = {
  kind?: TestKind | undefined;
  status?: string | undefined;
  environmentId?: string | undefined;
  trigger?: RunTriggerType | undefined;
  q?: string | undefined;
  page?: number | undefined;
  sort?: 'when' | 'name' | 'status' | 'duration' | undefined;
  order?: 'asc' | 'desc' | undefined;
};

export const PAGE_SIZE = 25;
const STATUSES = RunStatusSchema.options;

export const runFilters = (s: RunsSearch): RunFilters => ({
  ...(s.kind ? { kind: s.kind } : {}),
  ...(s.status ? { status: s.status } : {}),
  ...(s.environmentId ? { environmentId: s.environmentId } : {}),
  ...(s.trigger ? { trigger: s.trigger } : {}),
  ...(s.q ? { q: s.q } : {}),
  ...(s.sort ? { sort: s.sort } : {}),
  ...(s.order ? { order: s.order } : {}),
  page: s.page ?? 1,
  pageSize: PAGE_SIZE,
});

function Failure({ run }: { run: RunSummary }) {
  if (!run.failure) return null;
  return (
    <span className="text-muted-text">
      {run.kind === 'workflow' ? (
        <span>
          Step {run.failure.stepIndex + 1} › {run.failure.stepName}:{' '}
        </span>
      ) : null}
      <span>{run.failure.message}</span>
    </span>
  );
}

function Row({
  run,
  child = false,
  expanded,
  onToggle,
}: {
  run: RunSummary;
  child?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const by = run.startedBy ? ` · by ${run.startedBy.name}` : '';
  const sub =
    run.kind === 'suite'
      ? `Suite · ${run.counts.passed} passed${run.counts.failed ? `, ${run.counts.failed} failed` : ''}`
      : `${kindLabel(run.kind)}${by}`;
  return (
    <tr className="border-b border-border last:border-0 hover:bg-surface-hover/50">
      <td className="px-4 py-2">
        <RunStatus status={run.status} />
      </td>
      <td className={child ? 'py-2 pr-4 pl-10' : 'px-4 py-2'}>
        <div className="flex items-start gap-1">
          {onToggle ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={`Show the tests of ${run.refName} #${run.runNumber}`}
              onClick={onToggle}
              className="mt-0.5 rounded-sm text-muted-text hover:text-text"
            >
              {expanded ? (
                <ChevronDown aria-hidden="true" className="size-4" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-4" />
              )}
            </button>
          ) : null}
          <div className="grid">
            <Link
              to="/runs/$runId"
              params={{ runId: run.id }}
              data-run-row
              className="font-medium hover:underline focus-visible:underline"
            >
              {run.refName} #{run.runNumber}
            </Link>
            {!child ? <span className="text-xs text-muted-text">{sub}</span> : null}
          </div>
        </div>
      </td>
      <td className="px-4 py-2 text-muted-text">{child ? null : <RunOrigin run={run} />}</td>
      <td className="px-4 py-2">
        {run.environment ? (
          <span className="flex flex-wrap items-center gap-1">
            {run.environment.name}
            {run.environment.protected ? <ProductionChip /> : null}
          </span>
        ) : (
          <span className="text-muted-text">None</span>
        )}
      </td>
      <td className="px-4 py-2 whitespace-nowrap text-muted-text">
        {formatDateTime(run.startedAt ?? run.createdAt)}
      </td>
      <td className="px-4 py-2 text-right whitespace-nowrap text-muted-text">
        {run.durationMs !== null ? formatDuration(run.durationMs) : '—'}
      </td>
      <td className="max-w-80 px-4 py-2">
        <Failure run={run} />
      </td>
    </tr>
  );
}

function SuiteRows({ run }: { run: RunSummary }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({ ...runQuery(useCurrentWorkspaceId(), run.id), enabled: open });
  return (
    <>
      <Row run={run} expanded={open} onToggle={() => setOpen(!open)} />
      {open ? (detail.data?.children ?? []).map((c) => <Row key={c.id} run={c} child />) : null}
      {open && detail.isPending ? (
        <tr>
          <td colSpan={7} className="px-10 py-2 text-xs text-muted-text">
            Loading its tests…
          </td>
        </tr>
      ) : null}
    </>
  );
}

// Every run in the workspace, newest first, filtered and paged on the server.
export function RunsList({
  search,
  onSearch,
}: {
  search: RunsSearch;
  onSearch: (next: RunsSearch) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const environments = useEnvironments();
  const runs = useQuery({
    ...runsQuery(workspaceId, runFilters(search)),
    placeholderData: keepPreviousData,
  });
  const page = search.page ?? 1;
  const statuses = search.status ? search.status.split(',') : [];
  const filtered = Boolean(
    search.kind || search.status || search.environmentId || search.trigger || search.q,
  );
  const change = (patch: RunsSearch) => onSearch({ ...search, ...patch, page: undefined });

  const rows = useRef<HTMLTableSectionElement>(null);
  const move = (step: 1 | -1) => {
    const links = [...(rows.current?.querySelectorAll<HTMLAnchorElement>('a[data-run-row]') ?? [])];
    if (links.length === 0) return;
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = at === -1 ? (step === 1 ? 0 : links.length - 1) : at + step;
    links[Math.max(0, Math.min(links.length - 1, next))]?.focus();
  };
  useHotkey('j', () => move(1));
  useHotkey('k', () => move(-1));

  const sortBy = (sort: NonNullable<RunsSearch['sort']>) => {
    const current = search.sort ?? 'when';
    const order = current === sort && (search.order ?? 'desc') === 'desc' ? 'asc' : 'desc';
    change({
      sort: sort === 'when' && order === 'desc' ? undefined : sort,
      order: order === 'desc' ? undefined : order,
    });
  };
  const sortHeader = (
    sort: NonNullable<RunsSearch['sort']>,
    children: ReactNode,
    right = false,
  ) => {
    const active = (search.sort ?? 'when') === sort;
    const order = search.order ?? 'desc';
    return (
      <th
        scope="col"
        aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : undefined}
        className={right ? 'px-4 py-2 text-right font-medium' : 'px-4 py-2 font-medium'}
      >
        <button
          type="button"
          onClick={() => sortBy(sort)}
          className="inline-flex items-center gap-1 hover:text-text"
        >
          {children}
          {active ? (
            order === 'asc' ? (
              <ArrowUp aria-hidden="true" className="size-3" />
            ) : (
              <ArrowDown aria-hidden="true" className="size-3" />
            )
          ) : null}
        </button>
      </th>
    );
  };

  let body: ReactNode;
  if (runs.isPending) body = <Skeleton className="mx-6 my-5 h-48" />;
  else if (runs.isError)
    body = (
      <ErrorState
        title="Couldn't load the runs"
        body={formErrorMessage(runs.error)}
        onRetry={() => void runs.refetch()}
      />
    );
  else if (runs.data.total === 0 && !filtered && page === 1)
    body = (
      <EmptyState
        icon={Play}
        title="No runs yet"
        body="Run a test to see its result here."
        action={
          <Button asChild variant="outline">
            <Link to="/tests">Go to Tests</Link>
          </Button>
        }
      />
    );
  else {
    const { total } = runs.data;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    body = (
      <div className="grid gap-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Search runs"
            placeholder="Search runs"
            className="w-56"
            value={search.q ?? ''}
            onChange={(e) => change({ q: e.currentTarget.value || undefined })}
          />
          <NativeSelect
            aria-label="Kind"
            className="w-40"
            value={search.kind ?? ''}
            onChange={(e) => change({ kind: (e.currentTarget.value as TestKind) || undefined })}
          >
            <option value="">All kinds</option>
            <option value="test-case">Test cases</option>
            <option value="workflow">Workflows</option>
            <option value="suite">Suites</option>
          </NativeSelect>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                Status:{' '}
                {statuses.length ? statuses.map((s) => statusLabel(s as never)).join(', ') : 'All'}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent aria-label="Status">
              {STATUSES.map((s) => (
                <DropdownMenuCheckboxItem
                  key={s}
                  checked={statuses.includes(s)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => {
                    const next = on ? [...statuses, s] : statuses.filter((x) => x !== s);
                    change({ status: next.length ? next.join(',') : undefined });
                  }}
                >
                  {statusLabel(s)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <NativeSelect
            aria-label="Environment"
            className="w-44"
            value={search.environmentId ?? ''}
            onChange={(e) => change({ environmentId: e.currentTarget.value || undefined })}
          >
            <option value="">All environments</option>
            {(environments.data?.environments ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Origin"
            className="w-36"
            value={search.trigger ?? ''}
            onChange={(e) =>
              change({ trigger: (e.currentTarget.value as RunTriggerType) || undefined })
            }
          >
            <option value="">All origins</option>
            <option value="manual">Manual</option>
            <option value="schedule">Scheduled</option>
            <option value="ci">CI</option>
          </NativeSelect>
          {filtered ? (
            <Button variant="ghost" onClick={() => onSearch({})}>
              Clear filters
            </Button>
          ) : null}
        </div>
        {runs.data.runs.length === 0 ? (
          <p className="text-sm text-muted-text">No runs match these filters.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table aria-label="Runs" className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted-text">
                <tr className="border-b border-border">
                  {sortHeader('status', 'Status')}
                  {sortHeader('name', 'Test')}
                  <th scope="col" className="px-4 py-2 font-medium">
                    Origin
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Environment
                  </th>
                  {sortHeader('when', 'Started')}
                  {sortHeader('duration', 'Duration', true)}
                  <th scope="col" className="px-4 py-2 font-medium">
                    Failure
                  </th>
                </tr>
              </thead>
              <tbody ref={rows}>
                {runs.data.runs.map((r) => (
                  <Fragment key={r.id}>
                    {r.kind === 'suite' ? <SuiteRows run={r} /> : <Row run={r} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-text">
          <p>
            {total} {total === 1 ? 'run' : 'runs'}
            {filtered ? ' match' : ''} · <Kbd>j</Kbd>/<Kbd>k</Kbd> to move, <Kbd>Enter</Kbd> to open
          </p>
          {pages > 1 ? (
            <nav aria-label="Pages" className="flex items-center gap-2">
              <span>
                Page {page} of {pages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => onSearch({ ...search, page: page - 1 > 1 ? page - 1 : undefined })}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => onSearch({ ...search, page: page + 1 })}
              >
                Next
              </Button>
            </nav>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Runs"
        description="Every run in this workspace, newest first. Open one to see why it failed."
      />
      {body}
    </>
  );
}
