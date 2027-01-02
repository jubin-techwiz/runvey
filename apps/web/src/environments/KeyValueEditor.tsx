import { Plus, Trash2 } from 'lucide-react';
import { get, type UseFormReturn, useFieldArray } from 'react-hook-form';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { type EnvironmentFormValues, emptyRow, type KeyValueRow } from './environment-form.ts';

type Kind = 'variables' | 'headers';
// The environment's own rows, or one API's rows in it.
type RowsPath = Kind | `apis.${number}.${Kind}`;

const LABELS: Record<Kind, { one: string; name: string; add: string }> = {
  variables: { one: 'Variable', name: 'Name', add: 'Add variable' },
  headers: { one: 'Header', name: 'Header', add: 'Add header' },
};

// Rows of name and value, for variables (with a Secret column) and default headers. With `path`,
// the rows of one API's settings; `owner` then starts each label ("Pets API variable 1 name").
// A hidden value shows as dots with Replace; its name stays fixed, because the saved value
// belongs to that name.
export function KeyValueEditor({
  form,
  kind,
  disabled,
  path = kind,
  owner,
}: {
  form: UseFormReturn<EnvironmentFormValues>;
  kind: Kind;
  disabled: boolean;
  path?: RowsPath;
  owner?: string;
}) {
  const { control, register, watch, setValue, setFocus, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: path as Kind });
  const label = LABELS[kind];
  const one = owner ? `${owner} ${label.one.toLowerCase()}` : label.one;
  const secrets = kind === 'variables';
  const errors = get(formState.errors, path) as
    | Array<{ name?: { message?: string }; value?: { message?: string } } | undefined>
    | undefined;
  const at = (i: number) => `${path}.${i}` as `${Kind}.${number}`;

  return (
    <div className="grid gap-2">
      {fields.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-text">
              <tr>
                <th scope="col" className="pb-1.5 pr-2 font-medium">
                  {label.name}
                </th>
                <th scope="col" className="pb-1.5 pr-2 font-medium">
                  Value
                </th>
                {secrets ? (
                  <th scope="col" className="pb-1.5 pr-2 font-medium">
                    Secret
                  </th>
                ) : null}
                <th scope="col" className="pb-1.5 font-medium">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {fields.map((field, i) => {
                const n = i + 1;
                const row = watch(at(i)) as KeyValueRow | undefined;
                const nameError = errors?.[i]?.name?.message;
                const valueError = errors?.[i]?.value?.message;
                const nameId = `${path}-${field.id}-name`;
                const valueId = `${path}-${field.id}-value`;
                return (
                  <tr key={field.id} className="align-top">
                    <td className="py-1 pr-2">
                      <Input
                        aria-label={`${one} ${n} name`}
                        className="font-mono"
                        readOnly={row?.hidden}
                        disabled={disabled}
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? nameId : undefined}
                        {...register(`${at(i)}.name`)}
                      />
                      {nameError ? (
                        <p id={nameId} className="mt-1 text-xs font-medium text-danger">
                          {nameError}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-1 pr-2">
                      {row?.hidden ? (
                        <span className="flex h-9 items-center gap-2">
                          <span className="font-mono text-muted-text" aria-hidden="true">
                            ••••••••
                          </span>
                          <span className="text-xs text-muted-text">Hidden</span>
                          {disabled ? null : (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              aria-label={`Replace ${row.name}`}
                              onClick={() => {
                                setValue(`${at(i)}.hidden`, false, { shouldDirty: true });
                                setValue(`${at(i)}.value`, '', { shouldDirty: true });
                                setTimeout(() => setFocus(`${at(i)}.value`), 0);
                              }}
                            >
                              Replace
                            </Button>
                          )}
                        </span>
                      ) : (
                        <>
                          <Input
                            aria-label={`${one} ${n} value`}
                            className="font-mono"
                            type={row?.secret ? 'password' : 'text'}
                            autoComplete="off"
                            disabled={disabled}
                            aria-invalid={valueError ? true : undefined}
                            aria-describedby={valueError ? valueId : undefined}
                            {...register(`${at(i)}.value`)}
                          />
                          {valueError ? (
                            <p id={valueId} className="mt-1 text-xs font-medium text-danger">
                              {valueError}
                            </p>
                          ) : row?.needsValue && row.value === '' ? (
                            <p className="mt-1 text-xs font-medium text-warning">Needs a value</p>
                          ) : null}
                        </>
                      )}
                    </td>
                    {secrets ? (
                      <td className="py-1 pr-2">
                        <span className="flex h-9 items-center">
                          <input
                            type="checkbox"
                            aria-label={`${one} ${n} secret`}
                            className="size-4 accent-primary"
                            // A hidden value stays secret until it is replaced.
                            disabled={disabled || row?.hidden}
                            {...register(`${at(i)}.secret`)}
                          />
                        </span>
                      </td>
                    ) : null}
                    <td className="py-1">
                      {disabled ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${one.toLowerCase()} ${n}`}
                          onClick={() => remove(i)}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {disabled ? null : (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => append(emptyRow())}>
            <Plus aria-hidden="true" />
            {label.add}
          </Button>
        </div>
      )}
    </div>
  );
}
