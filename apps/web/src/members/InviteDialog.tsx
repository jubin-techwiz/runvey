import { InvitationLink, type Workspace, type WorkspaceRole } from '@runvey/contracts';
import { useMutation } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { formatDate } from '@/settings/format.ts';
import { Button } from '@/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { ROLE_LABELS, rolesFor } from './roles.ts';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// A single-use link that creates an account and joins this workspace. No email is sent in M1,
// so the link is copied for you to pass on, and shown once.
export function InviteDialog({
  workspace,
  open,
  onOpenChange,
}: {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [role, setRole] = useState<WorkspaceRole>('editor');
  const create = useMutation({
    mutationFn: () =>
      api('POST', `/workspaces/${workspace.id}/invitations`, {
        body: { role },
        schema: InvitationLink,
        workspaceId: workspace.id,
      }),
    onSuccess: async ({ link }) => {
      toast(
        (await copy(link))
          ? 'Invitation link copied'
          : 'Invitation link created. Copy it from the box below.',
      );
    },
  });

  const close = (next: boolean) => {
    if (!next) {
      create.reset();
      setRole('editor');
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to {workspace.name}</DialogTitle>
          <DialogDescription>
            The link creates an account and adds it to this workspace. It works once and you see it
            only now.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <FormAlert message={create.isError ? formErrorMessage(create.error) : null} />
          {create.data ? (
            <>
              <FormField
                label="Invitation link"
                hint={`Expires ${formatDate(create.data.expiresAt)}.`}
              >
                <Input
                  readOnly
                  value={create.data.link}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </FormField>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={async () => {
                    if (create.data && (await copy(create.data.link)))
                      toast('Invitation link copied');
                  }}
                >
                  <Copy aria-hidden="true" />
                  Copy link
                </Button>
                <Button onClick={() => close(false)}>Done</Button>
              </DialogFooter>
            </>
          ) : (
            <>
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
                <Button variant="outline" onClick={() => close(false)}>
                  Cancel
                </Button>
                <Button disabled={create.isPending} onClick={() => create.mutate()}>
                  Create invitation link
                </Button>
              </DialogFooter>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
