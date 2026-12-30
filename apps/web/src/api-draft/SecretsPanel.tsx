import type { ApiDraftVariable } from '@runvey/contracts';
import { FormField } from '@/components/FormField.tsx';
import { Input } from '@/ui/input.tsx';

// Values for the draft's secrets, for a preview run only. They stay in this page's memory, are
// sent with a preview, and never go into the draft or the workflow it creates.
export function SecretsPanel({
  variables,
  values,
  onChange,
}: {
  variables: ApiDraftVariable[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  const secrets = variables.filter((v) => v.secret);
  if (secrets.length === 0) return null;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">Secrets</legend>
      <p className="text-xs text-muted-text">
        For a preview only: kept in this page and never saved. The workflow takes each from the
        environment's secret variables.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {secrets.map((v) => (
          <FormField key={v.name} label={`Value for {{${v.name}}} (preview only)`}>
            <Input
              type="password"
              autoComplete="off"
              value={values[v.name] ?? ''}
              onChange={(e) => onChange(v.name, e.currentTarget.value)}
            />
          </FormField>
        ))}
      </div>
    </fieldset>
  );
}
