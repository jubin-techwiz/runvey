import { Plus, Trash2 } from 'lucide-react';
import { type UseFormReturn, useFieldArray } from 'react-hook-form';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { type EnvironmentFormValues, emptyRow } from './environment-form.ts';

type Kind = 'variables' | 'headers';

const LABELS: Record<Kind, { one: string; name: string; add: string }> = {
  variables: { one: 'Variable', name: 'Name', add: 'Add variable' },
  headers: { one: 'Header', name: 'Header', add: 'Add header' },
};

// Rows of name and value, for variables (with a Secret column) and default headers.
// A hidden value shows as dots with Replace; its name stays fixed, because the saved value
// belongs to that name.
export function KeyValueEditor({
  form,
  kind,
  disabled,
}: {
  form: UseFormReturn<EnvironmentFormValues>;
  kind: Kind;
  disabled: boolean;
}) {
  const { control, register, watch, setValue, setFocus, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: kind });
  const label = LABELS[kind];
  const secrets = kind === 'variables';
  const errors = formState.errors[kind];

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
                const row = watch(`${kind}.${i}`);
                const nameError = errors?.[i]?.name?.message;
                const valueError = errors?.[i]?.value?.message;
                const nameId = `${kind}-${field.id}-name`;
                const valueId = `${kind}-${field.id}-value`;
                return (
                  <tr key={field.id} className="align-top">
                    <td className="py-1 pr-2">
                      <Input
                        aria-label={`${label.one} ${n} name`}
                        className="font-mono"
                        readOnly={row?.hidden}
                        disabled={disabled}
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? nameId : undefined}
                        {...register(`${kind}.${i}.name`)}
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
                                setValue(`${kind}.${i}.hidden`, false, { shouldDirty: true });
                                setValue(`${kind}.${i}.value`, '', { shouldDirty: true });
                                setTimeout(() => setFocus(`${kind}.${i}.value`), 0);
                              }}
                            >
                              Replace
                            </Button>
                          )}
                        </span>
                      ) : (
                        <>
                          <Input
                            aria-label={`${label.one} ${n} value`}
                            className="font-mono"
                            type={row?.secret ? 'password' : 'text'}
                            autoComplete="off"
                            disabled={disabled}
                            aria-invalid={valueError ? true : undefined}
                            aria-describedby={valueError ? valueId : undefined}
                            {...register(`${kind}.${i}.value`)}
                          />
                          {valueError ? (
                            <p id={valueId} className="mt-1 text-xs font-medium text-danger">
                              {valueError}
                            </p>
                          ) : null}
                        </>
                      )}
                    </td>
                    {secrets ? (
                      <td className="py-1 pr-2">
                        <span className="flex h-9 items-center">
                          <input
                            type="checkbox"
                            aria-label={`${label.one} ${n} secret`}
                            className="size-4 accent-primary"
                            // A hidden value stays secret until it is replaced.
                            disabled={disabled || row?.hidden}
                            {...register(`${kind}.${i}.secret`)}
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
                          aria-label={`Remove ${label.one.toLowerCase()} ${n}`}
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
