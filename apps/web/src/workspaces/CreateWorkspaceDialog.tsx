import { zodResolver } from '@hookform/resolvers/zod';
import { CreateWorkspaceRequest, Workspace } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api } from '@/api/client.ts';
import { workspacesQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { rememberWorkspace } from '@/auth/workspace-choice.ts';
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
import { Input } from '@/ui/input.tsx';

// A new team workspace; you become its first owner and start working in it.
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof CreateWorkspaceRequest>, unknown, CreateWorkspaceRequest>({
    resolver: zodResolver(CreateWorkspaceRequest),
    defaultValues: { name: '' },
  });

  const close = (next: boolean) => {
    if (!next) {
      reset();
      setFailure(null);
    }
    onOpenChange(next);
  };

  const onSubmit = handleSubmit(async (body) => {
    setFailure(null);
    try {
      const created = await api('POST', '/workspaces', {
        body,
        schema: Workspace,
        workspaceId: null,
      });
      await queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
      rememberWorkspace(created.id);
      toast(`Created ${created.name}`);
      close(false);
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create workspace</DialogTitle>
          <DialogDescription>
            A team workspace holds shared environments, APIs and tests. You become its owner.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="grid gap-4">
          <FormAlert message={failure} />
          <FormField label="Name" error={errors.name?.message}>
            <Input autoComplete="off" {...register('name')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              Create workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
