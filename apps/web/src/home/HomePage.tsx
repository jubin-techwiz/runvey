import type { HomeSummary, RunSummary } from '@runvey/contracts';
import { OkResponse } from '@runvey/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Braces, ListChecks, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { api } from '@/api/client.ts';
import { homeQuery, useCurrentWorkspace } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { formatAgo, formatDuration } from '@/lib/format.ts';
import { RunStatus } from '@/runs/status.tsx';
import { formatDateTime } from '@/settings/format.ts';
import { kindLabel } from '@/tests/kind.ts';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { Checklist, checklistDone } from './Checklist.tsx';
import { ScheduleHealth } from './ScheduleHealth.tsx';
import { TrendChart } from './TrendChart.tsx';

// Minutes east of UTC, so the server counts days as this browser does.
export const browserTz = () => -new Date().getTimezoneOffset();

const failureText = (r: RunSummary) =>
  r.failure
    ? r.kind === 'workflow'
      ? `Step ${r.failure.stepIndex + 1} › ${r.failure.stepName}: ${r.failure.message}`
      : r.failure.message
    : null;

type Totals = HomeSummary['totals'];

function change(now: number, before: number, more: string, fewer: string, unit = ''): string {
  const d = now - before;
  if (d === 0) return 'Same as before';
  return d > 0 ? `${d}${unit} ${more}` : `${-d}${unit} ${fewer}`;
}

function Stat({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-text">{label}</dt>
      <dd className="text-xl font-semibold">{value}</dd>
      <dd className="text-xs text-muted-text">{delta}</dd>
    </div>
  );
}

function Stats({ totals, previous }: { totals: Totals; previous: Totals | null }) {
  const short = 'Not enough history yet';
  const rate = (t: Totals) => (t.passPercent === null ? null : Math.round(t.passPercent));
  const now = rate(totals);
  const before = previous ? rate(previous) : null;
  const rateDelta =
    !previous || now === null || before === null
      ? short
      : now === before
        ? 'Same as before'
        : now > before
          ? `Up ${now - before} points`
          : `Down ${before - now} points`;
  const avg = totals.avgDurationMs;
  const avgBefore = previous?.avgDurationMs ?? null;
  const avgDelta =
    !previous || avg === null || avgBefore === null
      ? short
      : avg === avgBefore
        ? 'Same as before'
        : `${formatDuration(Math.abs(avg - avgBefore))} ${avg > avgBefore ? 'slower' : 'faster'}`;
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Stat
        label="Runs"
        value={String(totals.runs)}
        delta={previous ? change(totals.runs, previous.runs, 'more', 'fewer') : short}
      />
      <Stat label="Pass rate" value={now === null ? '—' : `${now}%`} delta={rateDelta} />
      <Stat
        label="Failed"
        value={String(totals.failed)}
        delta={previous ? change(totals.failed, previous.failed, 'more', 'fewer') : short}
      />
      <Stat
        label="Avg duration"
        value={avg === null ? '—' : formatDuration(avg)}
        delta={avgDelta}
      />
    </dl>
  );
}

function Card({
  label,
  action,
  children,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="grid content-start gap-3 rounded-lg border border-border p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{label}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Attention({ failures }: { failures: RunSummary[] }) {
  return (
    <Card
      label="Needs attention"
      action={
        failures.length > 0 ? (
          <span className="text-xs text-muted-text">
            {failures.length} new {failures.length === 1 ? 'failure' : 'failures'}
          </span>
        ) : null
      }
    >
      {failures.length === 0 ? (
        <p className="text-sm text-muted-text">Nothing failed since your last visit.</p>
      ) : (
        <ul className="grid gap-2">
          {failures.map((r) => (
            <li key={r.id} className="flex items-start gap-2 text-sm">
              <RunStatus status={r.status} iconOnly className="mt-0.5" />
              <div className="grid min-w-0">
                <Link
                  to="/runs/$runId"
                  params={{ runId: r.id }}
                  className="font-medium hover:underline"
                >
                  {r.refName}
                  <span className="font-normal text-muted-text">
                    {' '}
                    · {kindLabel(r.kind)} · run #{r.runNumber}
                  </span>
                </Link>
                {failureText(r) ? <span className="truncate">{failureText(r)}</span> : null}
                <span className="text-xs text-muted-text">
                  {r.environment?.name ?? 'No environment'} ·{' '}
                  {formatAgo(r.finishedAt ?? r.createdAt)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Recent({ runs }: { runs: RunSummary[] }) {
  return (
    <Card
      label="Recent runs"
      action={
        <Link to="/runs" className="text-xs text-muted-text hover:underline">
          All runs
        </Link>
      }
    >
      {runs.length === 0 ? (
        <p className="text-sm text-muted-text">No runs yet.</p>
      ) : (
        <table aria-label="Recent runs" className="w-full text-left text-sm">
          <thead className="text-xs text-muted-text">
            <tr>
              <th scope="col" className="py-1 pr-3 font-medium">
                Status
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Test
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Environment
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Started
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Duration
              </th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="py-1.5 pr-3">
                  <RunStatus status={r.status} iconOnly />
                </td>
                <td className="py-1.5 pr-3">
                  <Link to="/runs/$runId" params={{ runId: r.id }} className="hover:underline">
                    {r.refName} #{r.runNumber}
                  </Link>
                  <span className="text-xs text-muted-text"> · {kindLabel(r.kind)}</span>
                </td>
                <td className="py-1.5 pr-3">
                  <span className="flex items-center gap-1">
                    {r.environment?.name ?? '—'}
                    {r.environment?.protected ? <ProductionChip /> : null}
                  </span>
                </td>
                <td className="py-1.5 pr-3 text-muted-text">
                  {formatAgo(r.startedAt ?? r.createdAt)}
                </td>
                <td className="py-1.5 text-right text-muted-text">
                  {r.durationMs !== null ? formatDuration(r.durationMs) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Slowest({ endpoints }: { endpoints: HomeSummary['slowestEndpoints'] }) {
  return (
    <Card label="Slowest endpoints">
      {endpoints.length === 0 ? (
        <p className="text-sm text-muted-text">No API requests in the last 14 days.</p>
      ) : (
        <table aria-label="Slowest endpoints" className="w-full text-left text-sm">
          <thead className="text-xs text-muted-text">
            <tr>
              <th scope="col" className="py-1 font-medium">
                Endpoint
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Slowest
              </th>
            </tr>
          </thead>
          <tbody>
            {endpoints.map((e) => (
              <tr key={`${e.method} ${e.path}`} className="border-t border-border">
                <td className="py-1.5 font-mono text-xs">
                  {e.method} {e.path}
                </td>
                <td className="py-1.5 text-right">{formatDuration(e.maxMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// Home: what failed since your last visit, the last 14 days, and what to do first.
export function HomePage() {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const summary = useQuery(homeQuery(workspaceId, browserTz()));
  const seen = useMutation({
    mutationFn: () => api('POST', '/home/seen', { schema: OkResponse, workspaceId }),
  });
  // Once per visit, after it has shown what was new; the next visit counts from now.
  const marked = useRef(false);
  const { mutate } = seen;
  useEffect(() => {
    if (summary.isSuccess && !marked.current) {
      marked.current = true;
      mutate();
    }
  }, [summary.isSuccess, mutate]);

  const newTest = canWrite ? (
    <Button asChild>
      <Link to="/tests">
        <ListChecks aria-hidden="true" />
        New test
      </Link>
    </Button>
  ) : null;

  if (summary.isPending)
    return (
      <>
        <PageHeader title="Home" />
        <Skeleton className="mx-6 my-5 h-64" />
      </>
    );
  if (summary.isError)
    return (
      <>
        <PageHeader title="Home" />
        <ErrorState
          title="Couldn't load Home"
          body={formErrorMessage(summary.error)}
          onRetry={() => void summary.refetch()}
        />
      </>
    );

  const h = summary.data;
  const nothingYet = !h.checklist.hasApi && !h.checklist.hasTest && !h.checklist.hasRun;
  if (nothingYet)
    return (
      <>
        <PageHeader title="Home" />
        <EmptyState
          icon={Sparkles}
          title="Welcome to Runvey"
          body="Import an API, create your first test and run it. Your failures and recent work will appear here."
          action={
            canWrite ? (
              <>
                <Button asChild>
                  <Link to="/apis/import">
                    <Braces aria-hidden="true" />
                    Import API
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/tests">
                    <ListChecks aria-hidden="true" />
                    New test
                  </Link>
                </Button>
              </>
            ) : undefined
          }
        />
      </>
    );

  return (
    <>
      <PageHeader
        title="Home"
        description={`Since your last visit on ${formatDateTime(h.since)}${workspace ? ` · ${workspace.name}` : ''}`}
        actions={newTest}
      />
      <div className="grid gap-4 px-6 py-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid content-start gap-4">
          <Attention failures={h.newFailures} />
          <Recent runs={h.recent} />
        </div>
        <div className="grid content-start gap-4">
          {checklistDone(h.checklist) ? null : <Checklist checklist={h.checklist} />}
          <ScheduleHealth schedules={h.schedules} canWrite={canWrite} />
          <Card
            label="Last 14 days"
            action={<span className="text-xs text-muted-text">vs the 14 days before</span>}
          >
            <Stats totals={h.totals} previous={h.previous} />
            <TrendChart trend={h.trend} />
          </Card>
          <Slowest endpoints={h.slowestEndpoints} />
        </div>
      </div>
    </>
  );
}
