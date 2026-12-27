import { zodResolver } from '@hookform/resolvers/zod';
import { Environment, OkResponse } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api, isApiError } from '@/api/client.ts';
import { environmentsQuery, selectedEnvironmentQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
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
import { Textarea } from '@/ui/textarea.tsx';
import {
  type EnvironmentFormValues,
  EnvironmentForm as FormSchema,
  toFormValues,
  toRequest,
} from './environment-form.ts';
import { KeyValueEditor } from './KeyValueEditor.tsx';

const VARIABLE_EXAMPLE = '{{name}}';

// Creates (environment null) or edits one environment. Saves the whole environment at once.
export function EnvironmentForm({
  workspaceId,
  environment,
  canEdit,
  onSaved,
  onDeleted,
  onCancel,
}: {
  workspaceId: string;
  environment: Environment | null;
  canEdit: boolean;
  onSaved: (saved: Environment) => void;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moreOpen, setMoreOpen] = useState(
    Boolean(
      environment &&
        (environment.requestTimeoutMs !== null ||
          environment.trustedHosts.length > 0 ||
          environment.allowInsecureTls),
    ),
  );
  const form = useForm<EnvironmentFormValues, unknown, z.output<typeof FormSchema>>({
    resolver: zodResolver(FormSchema),
    defaultValues: toFormValues(environment),
  });
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  const listKey = environmentsQuery(workspaceId).queryKey;
  const isNew = environment === null;
  const title = isNew ? 'New environment' : `Edit ${environment.name}`;

  const onSubmit = handleSubmit(async (values) => {
    setFailure(null);
    const body = toRequest(values);
    try {
      const saved = isNew
        ? await api('POST', '/environments', { body, schema: Environment, workspaceId })
        : await api('PATCH', `/environments/${environment.id}`, {
            body,
            schema: Environment,
            workspaceId,
          });
      queryClient.setQueryData(listKey, (old) =>
        old
          ? {
              environments: isNew
                ? [...old.environments, saved]
                : old.environments.map((e) => (e.id === saved.id ? saved : e)),
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
      reset(toFormValues(saved));
      toast(isNew ? `Created ${saved.name}` : 'Environment saved');
      onSaved(saved);
    } catch (err) {
      if (isApiError(err) && err.code === 'CONFLICT') {
        setError('name', { message: err.message }, { shouldFocus: true });
      } else {
        setFailure(formErrorMessage(err));
      }
    }
  });

  const remove = async () => {
    if (!environment) return;
    setFailure(null);
    try {
      await api('DELETE', `/environments/${environment.id}`, { schema: OkResponse, workspaceId });
      queryClient.setQueryData(listKey, (old) =>
        old ? { environments: old.environments.filter((e) => e.id !== environment.id) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({
        queryKey: selectedEnvironmentQuery(workspaceId).queryKey,
      });
      toast(`Deleted ${environment.name}`);
      onDeleted();
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  return (
    <form
      aria-label={title}
      noValidate
      onSubmit={onSubmit}
      className="flex min-w-0 flex-1 flex-col gap-5"
    >
      <FormAlert message={failure} />
      <fieldset disabled={!canEdit} className="grid min-w-0 gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" error={errors.name?.message}>
            <Input autoComplete="off" {...register('name')} />
          </FormField>
          <FormField label="Base URL" error={errors.baseUrl?.message}>
            <Input
              className="font-mono"
              inputMode="url"
              placeholder="https://api.example.com"
              autoComplete="off"
              {...register('baseUrl')}
            />
          </FormField>
        </div>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            {...register('protected')}
          />
          <span className="grid gap-0.5">
            <span className="text-sm font-medium text-text">Production environment</span>
            <span className="text-sm text-muted-text">
              Shows a Production badge in the top bar and asks before every manual request or run.
            </span>
          </span>
        </label>

        <section aria-labelledby="env-variables" className="grid gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="env-variables" className="text-sm font-semibold text-text">
              Variables
            </h2>
            <span className="text-xs text-muted-text">
              Use as <code className="font-mono">{VARIABLE_EXAMPLE}</code> in URLs, headers and
              bodies.
            </span>
          </div>
          <KeyValueEditor form={form} kind="variables" disabled={!canEdit} />
          <p className="text-xs text-muted-text">
            Secrets are encrypted at rest and never shown again. Saving without replacing keeps the
            stored value.
          </p>
        </section>

        <section aria-labelledby="env-headers" className="grid gap-2">
          <h2 id="env-headers" className="text-sm font-semibold text-text">
            Default headers
          </h2>
          <KeyValueEditor form={form} kind="headers" disabled={!canEdit} />
        </section>

        <div className="grid gap-3">
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="env-more"
            onClick={() => setMoreOpen((o) => !o)}
            className="flex w-fit items-center gap-1 rounded-md text-sm font-medium text-text hover:underline"
          >
            More options: timeout, trusted hosts, TLS
            <ChevronRight
              className={
                moreOpen ? 'size-4 rotate-90 transition-transform' : 'size-4 transition-transform'
              }
              aria-hidden="true"
            />
          </button>
          <div id="env-more" hidden={!moreOpen} className="grid max-w-md gap-4">
            <FormField
              label="Request timeout (ms)"
              hint="Leave empty for the 30-second default."
              error={errors.timeout?.message}
            >
              <Input inputMode="numeric" autoComplete="off" {...register('timeout')} />
            </FormField>
            <FormField
              label="Trusted hosts"
              hint="One per line. Credentials are sent only to the base URL's host and these."
              error={errors.trustedHosts?.message}
            >
              <Textarea rows={3} className="font-mono" {...register('trustedHosts')} />
            </FormField>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                {...register('allowInsecureTls')}
              />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium text-text">Skip TLS certificate checks</span>
                <span className="text-sm text-muted-text">
                  Only for internal APIs with self-signed certificates.
                </span>
              </span>
            </label>
          </div>
        </div>
      </fieldset>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button type="submit" disabled={isSubmitting || (!isNew && !isDirty)}>
            {isNew ? 'Create environment' : 'Save changes'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              reset();
              setFailure(null);
              onCancel();
            }}
          >
            Cancel
          </Button>
          <div className="flex-1" />
          {isNew ? null : (
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(true)}>
              Delete environment
            </Button>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-text">Viewers can use environments but not change them.</p>
      )}

      {environment ? (
        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete {environment.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its variables and secrets are deleted for everyone in this workspace. This can't be
              undone.
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => void remove()}>
                Delete environment
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </form>
  );
}
