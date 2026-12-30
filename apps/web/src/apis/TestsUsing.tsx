import type { ApiSummary, TestSummary } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { testsQuery, useCurrentWorkspace } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { formatAgo } from '@/lib/format.ts';
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { startRun } from '@/runs/start-run.ts';
import { RunStatus } from '@/runs/status.tsx';
import { kindLabel } from '@/tests/kind.ts';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

// The tests that call one endpoint of this API (test cases and workflow steps), with Run.
export function TestsUsing({
  endpoints,
  endpointId,
  onEndpoint,
}: {
  endpoints: ApiSummary[];
  endpointId: string | undefined;
  onEndpoint: (id: string) => void;
}) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  const queryClient = useQueryClient();
  const environment = useCurrentEnvironment();
  const endpoint = endpoints.find((e) => e.id === endpointId) ?? endpoints[0];
  const tests = useQuery({
    ...testsQuery(workspaceId, { apiId: endpoint?.id ?? '', pageSize: 100 }),
    enabled: endpoint !== undefined,
  });
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState<((yes: boolean) => void) | null>(null);
  if (!endpoint) return <p className="text-sm text-muted-text">This API has no endpoints.</p>;
  const label = `${endpoint.method} ${endpoint.path}`;

  const run = async (t: TestSummary) => {
    setFailure(null);
    try {
      const id = await startRun(
        { kind: t.kind, id: t.id },
        {
          workspaceId,
          likelyProtected: environment?.protected ?? false,
          confirm: () => new Promise<boolean>((answer) => setAsking(() => answer)),
        },
      );
      if (id) {
        toast(`Started a run of ${t.name}`);
        void queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] });
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };
  const answer = (yes: boolean) => {
    asking?.(yes);
    setAsking(null);
  };

  return (
    <div className="grid max-w-4xl gap-4">
      <div className="w-96 max-w-full">
        <FormField label="Endpoint">
          <NativeSelect value={endpoint.id} onChange={(e) => onEndpoint(e.currentTarget.value)}>
            {endpoints.map((e) => (
              <option key={e.id} value={e.id}>
                {e.method} {e.path}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <FormAlert message={failure} />
      {tests.isPending ? (
        <Skeleton className="h-24" />
      ) : tests.isError ? (
        <p role="alert" className="text-sm text-danger">
          {formErrorMessage(tests.error)}
        </p>
      ) : tests.data.tests.length === 0 ? (
        <p className="text-sm text-muted-text">No tests use {label} yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table aria-label={`Tests using ${label}`} className="w-full text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Kind
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last run
                </th>
                {canWrite ? (
                  <th scope="col" className="px-4 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {tests.data.tests.map((t) => (
                <tr key={t.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-2">
                    <Link
                      to="/tests/$testId"
                      params={{ testId: t.id }}
                      search={{ kind: t.kind }}
                      className="font-medium hover:underline"
                    >
                      {t.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{kindLabel(t.kind)}</td>
                  <td className="px-4 py-2">
                    {t.lastRun ? (
                      <span className="flex items-center gap-1">
                        <RunStatus status={t.lastRun.status} />
                        {t.lastRun.finishedAt ? (
                          <span className="text-muted-text">
                            · {formatAgo(t.lastRun.finishedAt)}
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-muted-text">Never run</span>
                    )}
                  </td>
                  {canWrite ? (
                    <td className="px-4 py-2 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Run ${t.name}`}
                        onClick={() => void run(t)}
                      >
                        <Play aria-hidden="true" />
                        Run
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <RunConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && answer(false)}
        environment={environment}
        method={endpoint.method}
        url={
          environment?.baseUrl
            ? `${environment.baseUrl.replace(/\/+$/, '')}${endpoint.path}`
            : endpoint.path
        }
        onConfirm={() => answer(true)}
      />
    </div>
  );
}
