import { MemberList, type Workspace, type WorkspaceRole } from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { memberCandidatesQuery, membersQuery, workspacesQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { Button } from '@/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { ROLE_LABELS, rolesFor } from './roles.ts';

// Adds someone who already has an account on this instance.
export function AddMemberDialog({
  workspace,
  open,
  onOpenChange,
}: {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const candidates = useQuery({ ...memberCandidatesQuery(workspace.id), enabled: open });
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('editor');
  const [missing, setMissing] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      api('POST', `/workspaces/${workspace.id}/members`, {
        body: { userId, role },
        schema: MemberList,
        workspaceId: workspace.id,
      }),
    onSuccess: (list) => {
      queryClient.setQueryData(membersQuery(workspace.id).queryKey, list);
      void queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
      const person = candidates.data?.candidates.find((c) => c.id === userId);
      toast(`Added ${person?.displayName ?? 'the member'}`);
      close(false);
    },
  });

  function close(next: boolean) {
    if (!next) {
      add.reset();
      setUserId('');
      setRole('editor');
      setMissing(false);
    }
    onOpenChange(next);
  }

  const people = candidates.data?.candidates ?? [];
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a member to {workspace.name}</DialogTitle>
          <DialogDescription>Choose someone who already has a Runvey account.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!userId) return setMissing(true);
            add.mutate();
          }}
        >
          <FormAlert
            message={
              add.isError
                ? formErrorMessage(add.error)
                : candidates.isError
                  ? formErrorMessage(candidates.error)
                  : null
            }
          />
          {candidates.isPending ? (
            <Skeleton className="h-9 w-full" />
          ) : people.length === 0 ? (
            <p className="text-sm text-muted-text">
              Everyone with an account is already a member. Invite new people with a link.
            </p>
          ) : (
            <FormField label="Person" error={missing ? 'Choose a person to add.' : undefined}>
              <NativeSelect
                value={userId}
                onChange={(e) => {
                  setUserId(e.currentTarget.value);
                  setMissing(false);
                }}
              >
                <option value="">Choose…</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} ({p.username})
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          <FormField label="Role">
            <NativeSelect
              value={role}
              onChange={(e) => setRole(e.currentTarget.value as WorkspaceRole)}
            >
              {rolesFor(workspace.role).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={add.isPending || people.length === 0}>
              Add member
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
