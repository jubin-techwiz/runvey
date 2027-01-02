import { zodResolver } from '@hookform/resolvers/zod';
import { type ApiSource, Environment, OkResponse } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api, isApiError } from '@/api/client.ts';
import { environmentsQuery, selectedEnvironmentQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { CheckboxField, FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { LearnMore } from '@/help/LearnMore.tsx';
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
  holdsSecrets,
  toFormValues,
  toRequest,
} from './environment-form.ts';
import { KeyValueEditor } from './KeyValueEditor.tsx';

const VARIABLE_EXAMPLE = '{{name}}';
const WEB_APP_EXAMPLE = '{{shop}}/checkout';
const CLASH = /^A variable and a web app can't both be called (.+)\.$/;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// Creates (environment null) or edits one environment. Saves the whole environment at once.
export function EnvironmentForm({
  workspaceId,
  environment,
  sources,
  canEdit,
  canManageUrls,
  onSaved,
  onDuplicated,
  onDeleted,
  onCancel,
}: {
  workspaceId: string;
  environment: Environment | null;
  // The workspace's imported APIs: each gets a row.
  sources: readonly ApiSource[];
  canEdit: boolean;
  // Admins: they may change where an environment holding secrets sends them.
  canManageUrls: boolean;
  onSaved: (saved: Environment) => void;
  onDuplicated: (copy: Environment) => void;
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
    defaultValues: toFormValues(environment, sources),
  });
  const webApps = useFieldArray({ control: form.control, name: 'webApps' });
  const [openApis, setOpenApis] = useState<ReadonlySet<string>>(new Set());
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
  // An editor may change values, but not where an environment holding secrets sends them.
  const urlsLocked = canEdit && !canManageUrls && holdsSecrets(environment);
  const fallback = form.watch('baseUrl').trim();
  const apiRows = form.watch('apis');

  const onSubmit = handleSubmit(async (values) => {
    setFailure(null);
    const body = toRequest(values);
    try {
      const saved = isNew
        ? await api('POST', '/environments', { body, schema: Environment, workspaceId })
        : await api('PATCH', `/environments/${environment.id}`, {
            // The copy being edited: the server refuses the save if someone changed it since.
            body: { ...body, expectedUpdatedAt: environment.updatedAt },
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
      reset(toFormValues(saved, sources));
      toast(isNew ? `Created ${saved.name}` : 'Environment saved');
      onSaved(saved);
    } catch (err) {
      const clash = isApiError(err) ? CLASH.exec(err.message) : null;
      const app = clash
        ? values.webApps.findIndex((w) => w.name.trim().toLowerCase() === clash[1]?.toLowerCase())
        : -1;
      if (isApiError(err) && err.code === 'CONFLICT') {
        setError('name', { message: err.message }, { shouldFocus: true });
      } else if (isApiError(err) && app >= 0) {
        setError(`webApps.${app}.name`, { message: err.message }, { shouldFocus: true });
      } else {
        setFailure(formErrorMessage(err));
      }
    }
  });

  const duplicate = async () => {
    if (!environment) return;
    setFailure(null);
    try {
      const copy = await api('POST', `/environments/${environment.id}/duplicate`, {
        schema: Environment,
        workspaceId,
      });
      queryClient.setQueryData(listKey, (old) =>
        old ? { environments: [...old.environments, copy] } : old,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
      const empty = [...copy.variables, ...copy.apis.flatMap((a) => a.variables)].filter(
        (v) => v.needsValue,
      ).length;
      toast(
        `Duplicated ${environment.name} as ${copy.name}. Production is off` +
          (empty > 0
            ? `, and ${count(empty, 'secret')} need a value before runs can use them.`
            : '.'),
      );
      onDuplicated(copy);
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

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
        {urlsLocked ? (
          <p
            role="note"
            className="rounded-md border border-border bg-surface p-3 text-sm text-text"
          >
            Only admins change where this environment's secrets go. You can still edit names, values
            and headers.
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" error={errors.name?.message}>
            <Input autoComplete="off" {...register('name')} />
          </FormField>
          <FormField
            label="Fallback base URL"
            hint="Used by every API that has no URL of its own here."
            error={errors.baseUrl?.message}
          >
            <Input
              className="font-mono"
              inputMode="url"
              placeholder="https://api.example.com"
              autoComplete="off"
              readOnly={urlsLocked}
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

        <section aria-labelledby="env-apis" className="grid gap-2">
          <h2 id="env-apis" className="text-sm font-semibold text-text">
            APIs
          </h2>
          <p className="text-xs text-muted-text">
            Each imported API's address in this environment. Its headers and variables go only to
            that address.
          </p>
          {apiRows.length === 0 ? (
            <p className="text-sm text-muted-text">
              Import an API to give it its own address here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-text">
                  <tr>
                    <th scope="col" className="pb-1.5 pr-2 font-medium">
                      API
                    </th>
                    <th scope="col" className="pb-1.5 pr-2 font-medium">
                      Base URL here
                    </th>
                    <th scope="col" className="pb-1.5 font-medium">
                      Headers and variables
                    </th>
                  </tr>
                </thead>
                {apiRows.map((row, i) => {
                  const open = openApis.has(row.sourceId);
                  const detailsId = `env-api-${row.sourceId}`;
                  const set = row.headers.length + row.variables.length;
                  const urlError = errors.apis?.[i]?.baseUrl?.message;
                  const urlErrorId = `${detailsId}-url-error`;
                  const placeholder = fallback
                    ? `Uses the fallback: ${fallback}`
                    : row.ownUrl
                      ? `Uses its own URL: ${row.ownUrl}`
                      : 'Not set';
                  return (
                    <tbody key={row.sourceId} className="border-t border-border">
                      <tr className="align-top">
                        <th scope="row" className="py-1.5 pr-2 font-medium text-text">
                          {row.sourceName}
                        </th>
                        <td className="py-1 pr-2">
                          <Input
                            aria-label={`${row.sourceName} base URL`}
                            className="font-mono"
                            inputMode="url"
                            autoComplete="off"
                            placeholder={placeholder}
                            readOnly={urlsLocked}
                            aria-invalid={urlError ? true : undefined}
                            aria-describedby={urlError ? urlErrorId : undefined}
                            {...register(`apis.${i}.baseUrl`)}
                          />
                          {urlError ? (
                            <p id={urlErrorId} className="mt-1 text-xs font-medium text-danger">
                              {urlError}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-expanded={open}
                            aria-controls={detailsId}
                            onClick={() =>
                              setOpenApis((was) => {
                                const next = new Set(was);
                                if (open) next.delete(row.sourceId);
                                else next.add(row.sourceId);
                                return next;
                              })
                            }
                          >
                            {set === 0
                              ? 'None'
                              : [
                                  row.headers.length > 0 ? count(row.headers.length, 'header') : '',
                                  row.variables.length > 0
                                    ? count(row.variables.length, 'variable')
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                            <span className="sr-only"> for {row.sourceName}</span>
                            <ChevronRight
                              aria-hidden="true"
                              className={
                                open ? 'rotate-90 transition-transform' : 'transition-transform'
                              }
                            />
                          </Button>
                        </td>
                      </tr>
                      <tr id={detailsId} hidden={!open}>
                        <td colSpan={3} className="bg-surface p-3">
                          <div className="grid gap-3">
                            <h3 className="text-xs font-semibold text-text">Variables</h3>
                            <KeyValueEditor
                              form={form}
                              kind="variables"
                              path={`apis.${i}.variables`}
                              owner={row.sourceName}
                              disabled={!canEdit}
                            />
                            <h3 className="text-xs font-semibold text-text">Headers</h3>
                            <KeyValueEditor
                              form={form}
                              kind="headers"
                              path={`apis.${i}.headers`}
                              owner={row.sourceName}
                              disabled={!canEdit}
                            />
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="env-web-apps" className="grid gap-2">
          <h2 id="env-web-apps" className="text-sm font-semibold text-text">
            Web apps
          </h2>
          <p className="text-xs text-muted-text">
            Browser steps reach them by name, for example{' '}
            <code className="font-mono">{WEB_APP_EXAMPLE}</code>. Their addresses count as this
            environment's hosts.
          </p>
          {webApps.fields.length > 0 ? (
            <ul className="grid gap-2">
              {webApps.fields.map((field, i) => {
                const n = i + 1;
                const name = form.watch(`webApps.${i}.name`);
                const nameError = errors.webApps?.[i]?.name?.message;
                const urlError = errors.webApps?.[i]?.url?.message;
                const nameId = `web-app-${field.id}-name`;
                const urlId = `web-app-${field.id}-url`;
                return (
                  <li
                    key={field.id}
                    className="grid items-start gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto]"
                  >
                    <div>
                      <Input
                        aria-label={`Web app ${n} name`}
                        className="font-mono"
                        autoComplete="off"
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? nameId : undefined}
                        {...register(`webApps.${i}.name`)}
                      />
                      {nameError ? (
                        <p id={nameId} className="mt-1 text-xs font-medium text-danger">
                          {nameError}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <Input
                        aria-label={`Web app ${n} URL`}
                        className="font-mono"
                        inputMode="url"
                        autoComplete="off"
                        placeholder="https://shop.example.com"
                        readOnly={urlsLocked}
                        aria-invalid={urlError ? true : undefined}
                        aria-describedby={urlError ? urlId : undefined}
                        {...register(`webApps.${i}.url`)}
                      />
                      {urlError ? (
                        <p id={urlId} className="mt-1 text-xs font-medium text-danger">
                          {urlError}
                        </p>
                      ) : null}
                    </div>
                    {!canEdit || urlsLocked ? (
                      <span />
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove web app ${name?.trim() || n}`}
                        onClick={() => webApps.remove(i)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {!canEdit || urlsLocked ? null : (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => webApps.append({ name: '', url: '' })}
              >
                <Plus aria-hidden="true" />
                Add web app
              </Button>
            </div>
          )}
        </section>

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
            stored value. <LearnMore topic="secrets" about="secrets" />
          </p>
        </section>

        <section aria-labelledby="env-headers" className="grid gap-2">
          <h2 id="env-headers" className="text-sm font-semibold text-text">
            Default headers
          </h2>
          <KeyValueEditor form={form} kind="headers" disabled={!canEdit} />
          <p className="text-xs text-muted-text">
            Sent with every request here. A token for one API belongs on that API's row.
          </p>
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
              hint="One per line. This environment's secrets go only to its API and web app addresses and these."
              error={errors.trustedHosts?.message}
            >
              <Textarea
                rows={3}
                className="font-mono"
                readOnly={urlsLocked}
                {...register('trustedHosts')}
              />
            </FormField>
            <CheckboxField
              id="env-insecure-tls"
              label="Skip TLS certificate checks"
              note="Only for internal APIs with self-signed certificates."
              {...register('allowInsecureTls')}
            />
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
            <Button type="button" variant="outline" onClick={() => void duplicate()}>
              Duplicate
            </Button>
          )}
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
