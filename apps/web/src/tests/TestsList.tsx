import {
  BulkDeletedTests,
  HttpMethod,
  type TestKind,
  type TestSummary,
  type UsedBy,
} from '@runvey/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Braces, ListChecks, Play, Trash2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { api } from '@/api/client.ts';
import { type TestFilters, testsQuery, useCurrentWorkspace } from '@/api/queries.ts';
import { MethodBadge } from '@/apis/MethodBadge.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { toast } from '@/components/Toaster.tsx';
import { formatAgo } from '@/lib/format.ts';
import { useHotkey } from '@/lib/hotkeys.ts';
import { startRun } from '@/runs/start-run.ts';
import { RunStatus } from '@/runs/status.tsx';
import { formatDate } from '@/settings/format.ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { FromApiDialog } from './FromApiDialog.tsx';
import { kindIcon, kindLabel, plural } from './kind.ts';
import { NewTestMenu } from './NewTestMenu.tsx';

export type TestsSearch = {
  kind?: TestKind | undefined;
  q?: string | undefined;
  page?: number | undefined;
};

const PAGE_SIZE = 50;

// The list's query filters; the route's loader prefetches with the same ones.
export const testFilters = (search: TestsSearch): TestFilters => ({
  ...(search.kind ? { kind: search.kind } : {}),
  ...(search.q ? { q: search.q } : {}),
  page: search.page ?? 1,
  pageSize: PAGE_SIZE,
});

// "GET /pets" reads as a method and a path; "4 steps" stays as it is.
function Detail({ detail }: { detail: string }) {
  const [first, ...rest] = detail.split(' ');
  if (rest.length > 0 && HttpMethod.safeParse(first).success)
    return (
      <span className="flex items-center gap-1">
        <MethodBadge method={first ?? ''} />
        <span className="truncate font-mono text-xs">{rest.join(' ')}</span>
      </span>
    );
  return <span className="text-muted-text">{detail}</span>;
}

function LastRun({ run }: { run: TestSummary['lastRun'] }) {
  if (!run) return <span className="text-muted-text">Never run</span>;
  return (
    <span className="flex items-center gap-1">
      <RunStatus status={run.status} />
      {run.finishedAt ? (
        <span className="text-muted-text">· {formatAgo(run.finishedAt)}</span>
      ) : null}
    </span>
  );
}

type Pending = { ids: string[]; usedBy: UsedBy };

// The Tests page: test cases, workflows and suites in one list, with New test, Run and Delete.
export function TestsList({
  search,
  onSearch,
}: {
  search: TestsSearch;
  onSearch: (next: TestsSearch) => void;
}) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const page = search.page ?? 1;
  const tests = useQuery({
    ...testsQuery(workspaceId, testFilters(search)),
    placeholderData: keepPreviousData,
  });
  const [fromApi, setFromApi] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ count: number; answer: (yes: boolean) => void } | null>(
    null,
  );

  const rows = useRef<HTMLTableSectionElement>(null);
  const move = (step: 1 | -1) => {
    const links = [
      ...(rows.current?.querySelectorAll<HTMLAnchorElement>('a[data-test-row]') ?? []),
    ];
    if (links.length === 0) return;
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = at === -1 ? (step === 1 ? 0 : links.length - 1) : at + step;
    links[Math.max(0, Math.min(links.length - 1, next))]?.focus();
  };
  useHotkey('j', () => move(1));
  useHotkey('k', () => move(-1));

  const shown = tests.data?.tests ?? [];
  const total = tests.data?.total ?? 0;
  const filtered = Boolean(search.kind || search.q);
  const change = (next: TestsSearch) => {
    setSelected([]);
    onSearch(next);
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((now) => (on ? [...now, id] : now.filter((x) => x !== id)));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });

  // Ask once for the whole batch, however many of its runs land on production.
  const askProduction = (count: number) =>
    new Promise<boolean>((resolve) => setAsking({ count, answer: resolve }));

  const runSelected = async () => {
    const targets = shown.filter((t) => selected.includes(t.id));
    let answer: Promise<boolean> | null = null;
    const confirm = () => {
      answer ??= askProduction(targets.length);
      return answer;
    };
    setBusy(true);
    setFailure(null);
    let started = 0;
    try {
      for (const t of targets) {
        if (await startRun({ kind: t.kind, id: t.id }, { workspaceId, confirm })) started++;
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
    if (started > 0) {
      toast(`Started ${plural(started, 'run')}`);
      void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
      await navigate({ to: '/runs' });
    }
  };

  const bulkDelete = async (ids: string[], dryRun: boolean) =>
    api('POST', '/tests/bulk-delete', {
      schema: BulkDeletedTests,
      body: dryRun ? { ids, dryRun } : { ids },
      workspaceId,
    });

  const askDelete = async () => {
    setFailure(null);
    try {
      const preview = await bulkDelete(selected, true);
      setPending({ ids: selected, usedBy: preview.usedBy });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  const remove = async (ids: string[]) => {
    try {
      const { deleted } = await bulkDelete(ids, false);
      toast(`Deleted ${plural(deleted, 'test')}`);
      setSelected([]);
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
    await refresh();
  };

  const createFromApi = (
    <Button onClick={() => setFromApi(true)}>
      <Braces aria-hidden="true" />
      Create a test from an API
    </Button>
  );

  let body: ReactNode;
  if (tests.isPending) body = <Skeleton className="mx-6 my-5 h-48" />;
  else if (tests.isError)
    body = (
      <ErrorState
        title="Couldn't load the tests"
        body={formErrorMessage(tests.error)}
        onRetry={() => void tests.refetch()}
      />
    );
  else if (total === 0 && !filtered && page === 1)
    body = (
      <EmptyState
        icon={ListChecks}
        title="No tests yet"
        body="Create one from an API you imported."
        action={canWrite ? createFromApi : undefined}
      />
    );
  else {
    const allChecked = shown.length > 0 && shown.every((t) => selected.includes(t.id));
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    body = (
      <div className="grid gap-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Search tests"
            placeholder="Search tests"
            className="w-64"
            value={search.q ?? ''}
            onChange={(e) => {
              const q = e.currentTarget.value;
              change({ ...search, q: q || undefined, page: undefined });
            }}
          />
          <NativeSelect
            aria-label="Kind"
            className="w-40"
            value={search.kind ?? ''}
            onChange={(e) => {
              const kind = e.currentTarget.value as TestKind | '';
              change({ ...search, kind: kind || undefined, page: undefined });
            }}
          >
            <option value="">All kinds</option>
            <option value="test-case">Test cases</option>
            <option value="workflow">Workflows</option>
            <option value="suite">Suites</option>
          </NativeSelect>
          {canWrite && selected.length > 0 ? (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-sm text-muted-text">{selected.length} selected</span>
              <Button variant="outline" disabled={busy} onClick={() => void runSelected()}>
                <Play aria-hidden="true" />
                Run
              </Button>
              <Button variant="outline" onClick={() => void askDelete()}>
                <Trash2 aria-hidden="true" />
                Delete
              </Button>
            </div>
          ) : null}
        </div>
        <FormAlert message={failure} />
        {shown.length === 0 ? (
          <p className="text-sm text-muted-text">No tests match these filters.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table aria-label="Tests" className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted-text">
                <tr className="border-b border-border">
                  {canWrite ? (
                    <th scope="col" className="w-10 px-4 py-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        aria-label="Select all"
                        checked={allChecked}
                        onChange={(e) =>
                          setSelected(e.currentTarget.checked ? shown.map((t) => t.id) : [])
                        }
                      />
                    </th>
                  ) : null}
                  <th scope="col" className="px-4 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Kind
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Detail
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Last run
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Updated
                  </th>
                </tr>
              </thead>
              <tbody ref={rows}>
                {shown.map((t) => {
                  const Icon = kindIcon(t.kind);
                  return (
                    <tr
                      key={t.id}
                      className="border-b border-border last:border-0 hover:bg-surface-hover/50"
                    >
                      {canWrite ? (
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            aria-label={`Select ${t.name}`}
                            checked={selected.includes(t.id)}
                            onChange={(e) => toggle(t.id, e.currentTarget.checked)}
                          />
                        </td>
                      ) : null}
                      <td className="px-4 py-2">
                        <Link
                          to="/tests/$testId"
                          params={{ testId: t.id }}
                          search={{ kind: t.kind }}
                          data-test-row
                          className="font-medium hover:underline focus-visible:underline"
                        >
                          {t.name}
                        </Link>
                        {t.tags.length > 0 ? (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {t.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-sm bg-surface px-1.5 text-xs text-muted-text"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-2">
                        <span className="flex items-center gap-1.5">
                          <Icon aria-hidden="true" className="size-4 text-muted-text" />
                          {kindLabel(t.kind)}
                        </span>
                      </td>
                      <td className="max-w-72 px-4 py-2">
                        <Detail detail={t.detail} />
                      </td>
                      <td className="px-4 py-2">
                        <LastRun run={t.lastRun} />
                      </td>
                      <td className="px-4 py-2 text-muted-text">{formatDate(t.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-text">
          <p>
            <Kbd>j</Kbd>/<Kbd>k</Kbd> to move, <Kbd>Enter</Kbd> to open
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
                onClick={() => change({ ...search, page: page - 1 > 1 ? page - 1 : undefined })}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => change({ ...search, page: page + 1 })}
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
        title="Tests"
        description="Test cases, workflows and suites. Run any of them against an environment."
        actions={canWrite ? <NewTestMenu onFromApi={() => setFromApi(true)} /> : null}
      />
      {body}
      <FromApiDialog open={fromApi} onOpenChange={setFromApi} />
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {plural(pending?.ids.length ?? 0, 'test')}?</AlertDialogTitle>
          <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
          {pending && pending.usedBy.length > 0 ? (
            <div className="grid gap-1 text-sm">
              <p>These still use them, and those steps will fail when they run:</p>
              <ul className="list-disc pl-5">
                {pending.usedBy.map((u) => (
                  <li key={u.id}>
                    <span className="font-medium">{u.name}</span>{' '}
                    <span className="text-muted-text">({kindLabel(u.kind).toLowerCase()})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-danger-foreground hover:bg-danger/90"
              onClick={() => pending && void remove(pending.ids)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) {
            asking?.answer(false);
            setAsking(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>
            Run {plural(asking?.count ?? 0, 'test')} on production?
          </AlertDialogTitle>
          <AlertDialogDescription>
            They send real requests to a production environment.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                asking?.answer(true);
                setAsking(null);
              }}
            >
              Run on production
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
