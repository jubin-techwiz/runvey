import type { Environment } from '@runvey/contracts';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { Plus, Server } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCurrentWorkspace, useEnvironments, useSources } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { EnvironmentForm } from '@/environments/EnvironmentForm.tsx';
import { EnvironmentGrid } from '@/environments/EnvironmentGrid.tsx';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { cn } from '@/lib/utils.ts';
import { canManageWorkspace } from '@/settings/permissions.ts';
import { SettingsPage } from '@/settings/SettingsPage.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

type EnvSearch = { env?: string | undefined };

export const Route = createFileRoute('/settings/environments')({
  validateSearch: (search: Record<string, unknown>): EnvSearch =>
    typeof search.env === 'string' ? { env: search.env } : {},
  component: EnvironmentsPage,
});

const NEW = 'new';
const varCount = (e: Environment) =>
  `${e.variables.length} ${e.variables.length === 1 ? 'var' : 'vars'}`;

function EnvironmentsPage() {
  const { env } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const workspace = useCurrentWorkspace();
  const environments = useEnvironments();
  // Each imported API gets a row in the form; if the list can't load, the saved rows still show.
  const sources = useSources();
  // Editors and up change environments (the server also limits who may redirect credentials).
  const canEdit = workspace !== null && workspace.role !== 'viewer';
  const open = (id: string | undefined) => void navigate({ search: id ? { env: id } : {} });

  const list = environments.data?.environments ?? [];
  const creating = env === NEW;
  const selected = creating ? null : (list.find((e) => e.id === env) ?? list[0] ?? null);

  const addButton = canEdit ? (
    <Button onClick={() => open(NEW)}>
      <Plus aria-hidden="true" />
      Add environment
    </Button>
  ) : null;

  let body: ReactNode;
  if (!workspace || environments.isPending || sources.isPending)
    body = <Skeleton className="h-64 w-full" />;
  else if (environments.isError)
    body = (
      <ErrorState
        title="Couldn't load the environments"
        body={formErrorMessage(environments.error)}
        onRetry={() => void environments.refetch()}
      />
    );
  else if (list.length === 0 && !creating)
    body = (
      <EmptyState
        icon={Server}
        title="No environments yet"
        body="Add an environment for each place you test, like Staging or Production."
        action={addButton}
      />
    );
  else
    body = (
      <div className="grid gap-6">
        {list.length > 0 ? (
          <EnvironmentGrid environments={list} sources={sources.data?.sources ?? []} />
        ) : null}
        <div className="flex flex-wrap items-start gap-5">
          <ul
            aria-label="Environments"
            className="flex w-full flex-col gap-0.5 rounded-lg border border-border p-1.5 sm:w-52 sm:shrink-0"
          >
            {list.map((e) => {
              const current = !creating && e.id === selected?.id;
              return (
                <li key={e.id}>
                  <Link
                    to="/settings/environments"
                    search={{ env: e.id }}
                    aria-current={current ? 'true' : undefined}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm text-muted-text hover:bg-surface-hover hover:text-text',
                      current && 'bg-surface-hover font-semibold text-text',
                    )}
                  >
                    <span className="truncate">{e.name}</span>
                    {e.protected ? (
                      <ProductionChip />
                    ) : (
                      <span className="shrink-0 text-xs text-muted-text">{varCount(e)}</span>
                    )}
                  </Link>
                </li>
              );
            })}
            {creating ? (
              <li>
                <span
                  aria-current="true"
                  className="flex rounded-md bg-surface-hover px-2.5 py-1.5 text-sm font-semibold text-text"
                >
                  New environment
                </span>
              </li>
            ) : null}
          </ul>
          <EnvironmentForm
            key={creating ? NEW : `${workspace.id}:${selected?.id}`}
            workspaceId={workspace.id}
            environment={selected}
            sources={sources.data?.sources ?? []}
            canEdit={canEdit}
            canManageUrls={canManageWorkspace(workspace)}
            onSaved={(saved) => {
              if (creating) open(saved.id);
            }}
            onDuplicated={(copy) => open(copy.id)}
            onDeleted={() => open(undefined)}
            onCancel={() => {
              if (creating) open(undefined);
            }}
          />
        </div>
      </div>
    );

  return (
    <SettingsPage
      wide
      title="Environments"
      description={
        workspace ? (
          <>
            Environments in <strong className="font-semibold text-text">{workspace.name}</strong>,
            shared with its members. One for each place you test; pick the active one from the top
            bar.
          </>
        ) : undefined
      }
      actions={list.length > 0 || creating ? addButton : null}
    >
      {body}
    </SettingsPage>
  );
}
