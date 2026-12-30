import type { Run, RunStatus as RunStatusValue } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { runQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { ResponseViewer } from '@/apis/ResponseViewer.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { formatAgo, formatBytes, formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { RunStatus } from '@/runs/status.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

const FINAL: RunStatusValue[] = ['passed', 'failed', 'error', 'cancelled'];
export const isFinal = (status: RunStatusValue) => FINAL.includes(status);

// How often an unfinished run is read again. Live progress over SSE replaces this in the
// workflow editor; one request needs no stream.
const POLL_MS = 1000;

// A test case's run: its status, each assertion with expected against actual, and the response.
export function RunResultPanel({ runId }: { runId: string }) {
  const run = useQuery({
    ...runQuery(useCurrentWorkspaceId(), runId),
    refetchInterval: (q) => (q.state.data && isFinal(q.state.data.status) ? false : POLL_MS),
  });
  return (
    <section
      aria-label="Last run"
      className="grid content-start gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Last run</h2>
        {run.data ? (
          <Link
            to="/runs/$runId"
            params={{ runId }}
            className="text-sm text-muted-text hover:underline"
          >
            Open run #{run.data.runNumber}
          </Link>
        ) : null}
      </div>
      {run.isPending ? (
        <Skeleton className="h-24" />
      ) : run.isError ? (
        <p role="alert" className="text-sm text-danger">
          {formErrorMessage(run.error)}
        </p>
      ) : (
        <RunBody run={run.data} />
      )}
    </section>
  );
}

function RunBody({ run }: { run: Run }) {
  const step = run.steps[0];
  const assertions = step?.assertions ?? [];
  const passed = assertions.filter((a) => a.passed).length;
  const response = step?.response ?? null;
  const contentType = response
    ? Object.entries(response.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1]
    : undefined;
  const facts = [
    run.environment?.name ?? 'No environment',
    run.durationMs !== null ? formatDuration(run.durationMs) : null,
    run.finishedAt ? formatAgo(run.finishedAt) : null,
    assertions.length > 0 ? `${passed} of ${assertions.length} passed` : null,
  ].filter(Boolean);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <RunStatus status={run.status} />
        <span className="text-muted-text">{facts.join(' · ')}</span>
      </div>
      {step?.error ? <p className="text-sm text-warning">{step.error}</p> : null}
      {assertions.length > 0 ? (
        <ul aria-label="Assertions" className="grid gap-2">
          {assertions.map((a, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: results keep the assertions' order
              key={i}
              className={cn(
                'grid gap-1 rounded-md border border-border bg-background px-3 py-2 text-sm',
              )}
            >
              <span className="flex items-center gap-2">
                <RunStatus status={a.passed ? 'passed' : 'failed'} iconOnly />
                <span className="font-mono text-xs">{a.name}</span>
              </span>
              {!a.passed ? (
                <dl className="grid grid-cols-[5rem_1fr] gap-x-2 pl-6 font-mono text-xs">
                  {a.expected !== undefined ? (
                    <>
                      <dt className="text-muted-text">Expected</dt>
                      <dd className="break-all">{a.expected}</dd>
                    </>
                  ) : null}
                  {a.actual !== undefined ? (
                    <>
                      <dt className="text-muted-text">Actual</dt>
                      <dd className="break-all">{a.actual}</dd>
                    </>
                  ) : null}
                  {a.detail ? <dd className="col-span-2 text-muted-text">{a.detail}</dd> : null}
                </dl>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {response ? (
        <div className="grid gap-2">
          <p className="flex flex-wrap items-center gap-x-3 text-sm">
            <span className="font-semibold">Response</span>
            <span className="font-mono">{`${response.status} ${response.statusText}`.trim()}</span>
            <span className="text-muted-text">
              {formatBytes(response.sizeBytes)}
              {contentType ? ` · ${contentType}` : ''}
            </span>
          </p>
          {response.bodyEncoding === 'base64' ? (
            <p className="text-sm text-muted-text">This response is binary, so it isn't shown.</p>
          ) : response.body === '' ? (
            <p className="text-sm text-muted-text">The response has no body.</p>
          ) : (
            <ResponseViewer body={response.body} {...(contentType ? { contentType } : {})} />
          )}
        </div>
      ) : null}
    </>
  );
}
