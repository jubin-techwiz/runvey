import {
  type Member,
  MemberList,
  OkResponse,
  type Workspace,
  type WorkspaceRole,
} from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { UserPlus, Users } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '@/api/client.ts';
import {
  membersQuery,
  useCurrentWorkspace,
  useSignedInUser,
  workspacesQuery,
} from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { AddMemberDialog } from '@/members/AddMemberDialog.tsx';
import { InviteDialog } from '@/members/InviteDialog.tsx';
import { ROLE_LABELS, rolesFor } from '@/members/roles.ts';
import { formatDate } from '@/settings/format.ts';
import { canManageWorkspace, isInstanceAdmin } from '@/settings/permissions.ts';
import { SettingsPage } from '@/settings/SettingsPage.tsx';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Badge } from '@/ui/badge.tsx';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const Route = createFileRoute('/settings/members')({ component: MembersPage });

function MembersPage() {
  const workspace = useCurrentWorkspace();
  const user = useSignedInUser();
  const [inviting, setInviting] = useState(false);
  const [adding, setAdding] = useState(false);
  const team = workspace?.kind === 'team';
  const manage = team && canManageWorkspace(workspace);

  const actions =
    workspace && manage ? (
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setAdding(true)}>
          Add member
        </Button>
        {isInstanceAdmin(user) ? (
          <Button onClick={() => setInviting(true)}>
            <UserPlus aria-hidden="true" />
            Invite
          </Button>
        ) : null}
      </div>
    ) : null;

  let body: ReactNode;
  if (!workspace) body = <Skeleton className="h-40 w-full" />;
  else if (!team)
    body = (
      <EmptyState
        icon={Users}
        title="Only you"
        body="A personal workspace is only yours. Create a team workspace to work with others."
      />
    );
  else body = <MemberTable workspace={workspace} myId={user?.id ?? ''} manage={manage} />;

  return (
    <SettingsPage
      title="Members"
      description={
        workspace ? (
          <>
            People in <strong className="font-semibold text-text">{workspace.name}</strong> and what
            they can do.
          </>
        ) : undefined
      }
      actions={actions}
    >
      {body}
      {workspace && manage ? (
        <>
          <InviteDialog workspace={workspace} open={inviting} onOpenChange={setInviting} />
          <AddMemberDialog workspace={workspace} open={adding} onOpenChange={setAdding} />
        </>
      ) : null}
    </SettingsPage>
  );
}

function MemberTable({
  workspace,
  myId,
  manage,
}: {
  workspace: Workspace;
  myId: string;
  manage: boolean;
}) {
  const queryClient = useQueryClient();
  const members = useQuery(membersQuery(workspace.id));
  const [removing, setRemoving] = useState<Member | null>(null);
  const key = membersQuery(workspace.id).queryKey;

  const setRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: WorkspaceRole }) =>
      api('PATCH', `/workspaces/${workspace.id}/members/${encodeURIComponent(userId)}`, {
        body: { role },
        schema: MemberList,
        workspaceId: workspace.id,
      }),
    onSuccess: (list) => {
      queryClient.setQueryData(key, list);
      // Your own role may have changed, and with it what you can do here.
      void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
    },
  });
  const remove = useMutation({
    mutationFn: (member: Member) =>
      api('DELETE', `/workspaces/${workspace.id}/members/${encodeURIComponent(member.userId)}`, {
        schema: OkResponse,
        workspaceId: workspace.id,
      }),
    onSuccess: async (_ok, member) => {
      toast(`Removed ${member.displayName}`);
      await queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
    },
  });

  if (members.isPending) return <Skeleton className="h-40 w-full" />;
  if (members.isError)
    return (
      <ErrorState
        title="Couldn't load the members"
        body={formErrorMessage(members.error)}
        onRetry={() => void members.refetch()}
      />
    );

  const failure = setRole.error ?? remove.error;
  const roles = rolesFor(workspace.role);
  const canTouch = (m: Member) => manage && (m.role !== 'owner' || workspace.role === 'owner');

  return (
    <div className="grid gap-3">
      <FormAlert message={failure ? formErrorMessage(failure) : null} />
      <div className="overflow-x-auto rounded-lg border border-border">
        <table aria-label={`Members of ${workspace.name}`} className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-muted-text">
            <tr className="border-b border-border">
              <th scope="col" className="px-4 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Role
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Added
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.data.members.map((m) => (
              <tr key={m.userId} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2 font-medium text-text">
                    {m.displayName}
                    {m.userId === myId ? <Badge variant="secondary">You</Badge> : null}
                    {m.status === 'disabled' ? <Badge variant="outline">Disabled</Badge> : null}
                  </div>
                  <div className="text-xs text-muted-text">{m.email ?? m.username}</div>
                </td>
                <td className="px-4 py-2.5">
                  {canTouch(m) ? (
                    <NativeSelect
                      className="w-32"
                      aria-label={`Role for ${m.displayName}`}
                      value={m.role}
                      disabled={setRole.isPending}
                      onChange={(e) => {
                        remove.reset();
                        setRole.mutate({
                          userId: m.userId,
                          role: e.currentTarget.value as WorkspaceRole,
                        });
                      }}
                    >
                      {(roles.includes(m.role) ? roles : [m.role, ...roles]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    <span className="text-text">{ROLE_LABELS[m.role]}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted-text">{formatDate(m.addedAt)}</td>
                <td className="px-4 py-2.5 text-right">
                  {canTouch(m) && m.userId !== myId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${m.displayName}`}
                      onClick={() => {
                        setRole.reset();
                        setRemoving(m);
                      }}
                    >
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>
            Remove {removing?.displayName} from {workspace.name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            They lose access to this workspace at once. Their account stays, and you can add them
            again later.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) remove.mutate(removing);
              }}
            >
              Remove member
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
