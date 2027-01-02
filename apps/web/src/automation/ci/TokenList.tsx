import { type ApiToken, OkResponse } from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { apiTokensQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { formatDate, formatDateTime } from '@/settings/format.ts';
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
import { Skeleton } from '@/ui/skeleton.tsx';
import { CreateTokenDialog } from './CreateTokenDialog.tsx';

// The workspace's API tokens, by prefix only. Admins create and revoke them (R4).
export function TokenList({ canManage }: { canManage: boolean }) {
  const workspaceId = useCurrentWorkspaceId();
  const { data, isPending, isError, refetch } = useQuery(apiTokensQuery(workspaceId));
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);

  return (
    <section aria-labelledby="api-tokens" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="api-tokens" className="text-base font-semibold">
            API tokens
          </h2>
          {canManage ? null : (
            <p className="text-sm text-muted-text">Only admins create or revoke tokens.</p>
          )}
        </div>
        {canManage ? (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            Create token
          </Button>
        ) : null}
      </div>
      {isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : isError ? (
        <ErrorState
          title="Couldn't load API tokens"
          body="Check that the server is running, then try again."
          onRetry={() => void refetch()}
        />
      ) : data.tokens.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No API tokens yet"
          body="A token lets a CI pipeline start runs here and read their results."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Token
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Scope
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Expires
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Last used
                </th>
                {canManage ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {data.tokens.map((t) => (
                <tr key={t.id} className="border-t border-border align-top">
                  <th scope="row" className="px-3 py-2.5 font-medium">
                    {t.name}
                    {t.allowProduction ? (
                      <span className="block text-xs font-normal text-danger">
                        Can run on protected environments
                      </span>
                    ) : null}
                  </th>
                  <td className="px-3 py-2.5 font-mono text-xs">{`${t.prefix}…`}</td>
                  <td className="px-3 py-2.5">{t.scope === 'run' ? 'Run' : 'Read'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {t.expiresAt ? formatDate(t.expiresAt) : 'Never'}
                    {t.expired ? (
                      <span className="ml-1.5 rounded-full border border-danger/50 px-1.5 text-xs font-medium text-danger">
                        Expired
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {t.lastUsedAt ? (
                      formatDateTime(t.lastUsedAt)
                    ) : (
                      <span className="text-muted-text">Never used</span>
                    )}
                  </td>
                  {canManage ? (
                    <td className="px-3 py-2.5 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Revoke ${t.name}`}
                        onClick={() => setRevoking(t)}
                      >
                        Revoke
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-text">
        Runvey keeps only a fingerprint of each token, so a lost token can't be shown again: revoke
        it and create another.
      </p>
      <CreateTokenDialog open={creating} onOpenChange={setCreating} />
      <RevokeDialog token={revoking} onClose={() => setRevoking(null)} />
    </section>
  );
}

function RevokeDialog({ token, onClose }: { token: ApiToken | null; onClose: () => void }) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: (t: ApiToken) =>
      api('DELETE', `/api-tokens/${encodeURIComponent(t.id)}`, {
        schema: OkResponse,
        workspaceId,
      }),
    onSuccess: async (_ok, t) => {
      await queryClient.invalidateQueries({ queryKey: ['api-tokens', workspaceId] });
      toast(`Revoked ${t.name}.`);
      onClose();
    },
  });
  return (
    <AlertDialog
      open={token !== null}
      onOpenChange={(o) => {
        if (!o) {
          revoke.reset();
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{`Revoke ${token?.name ?? 'this token'}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          Pipelines that use it stop working at once. This can't be undone.
        </AlertDialogDescription>
        <FormAlert message={revoke.error ? formErrorMessage(revoke.error) : null} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={revoke.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (token) revoke.mutate(token);
            }}
          >
            Revoke token
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
