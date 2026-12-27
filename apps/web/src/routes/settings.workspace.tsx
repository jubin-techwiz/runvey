import { zodResolver } from '@hookform/resolvers/zod';
import { Workspace, WorkspaceDescription, WorkspaceName } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '@/api/client.ts';
import { useCurrentWorkspace, workspacesQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { canManageWorkspace } from '@/settings/permissions.ts';
import { SettingsCard, SettingsPage } from '@/settings/SettingsPage.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { Textarea } from '@/ui/textarea.tsx';

export const Route = createFileRoute('/settings/workspace')({ component: WorkspacePage });

const WorkspaceForm = z.object({ name: WorkspaceName, description: WorkspaceDescription });

function WorkspacePage() {
  const workspace = useCurrentWorkspace();
  return (
    <SettingsPage
      title="General"
      description={
        workspace ? (
          <>
            Settings for <strong className="font-semibold text-text">{workspace.name}</strong>.
          </>
        ) : undefined
      }
    >
      {workspace ? (
        <WorkspaceDetails key={workspace.id} workspace={workspace} />
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </SettingsPage>
  );
}

function WorkspaceDetails({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const editable = canManageWorkspace(workspace);
  const personal = workspace.kind === 'personal';
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<z.input<typeof WorkspaceForm>, unknown, z.output<typeof WorkspaceForm>>({
    resolver: zodResolver(WorkspaceForm),
    defaultValues: { name: workspace.name, description: workspace.description ?? '' },
  });

  const onSubmit = handleSubmit(async ({ name, description }) => {
    setFailure(null);
    try {
      const saved = await api('PATCH', `/workspaces/${workspace.id}`, {
        body: { ...(personal ? {} : { name }), description: description || null },
        schema: Workspace,
        workspaceId: workspace.id,
      });
      reset({ name: saved.name, description: saved.description ?? '' });
      await queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey });
      toast('Workspace saved');
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  });

  return (
    <SettingsCard
      title="Details"
      description={
        editable ? undefined : 'Only owners and admins of this workspace can change these.'
      }
    >
      <form noValidate onSubmit={onSubmit} className="grid max-w-md gap-4">
        <FormAlert message={failure} />
        <FormField
          label="Name"
          hint={personal ? 'A personal workspace keeps your name.' : undefined}
          error={errors.name?.message}
        >
          <Input autoComplete="off" disabled={!editable || personal} {...register('name')} />
        </FormField>
        <FormField label="Description" error={errors.description?.message}>
          <Textarea rows={3} disabled={!editable} {...register('description')} />
        </FormField>
        {editable ? (
          <div className="flex gap-2">
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              Save changes
            </Button>
            {isDirty ? (
              <Button type="button" variant="outline" onClick={() => reset()}>
                Cancel
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>
    </SettingsCard>
  );
}
