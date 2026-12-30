import { Input } from '@/ui/input.tsx';
import { pathParamNames } from './request-draft.ts';

// One row per {name} in the URL; rows come and go as the URL changes.
export function PathParams({
  url,
  values,
  onChange,
}: {
  url: string;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
}) {
  const names = pathParamNames(url);
  if (names.length === 0)
    return (
      <p className="text-sm text-muted-text">
        This URL has no path parameters. Write one as <code className="font-mono">{'{name}'}</code>.
      </p>
    );
  return (
    <div className="grid gap-2">
      {names.map((name) => (
        <div key={name} className="grid grid-cols-[minmax(8rem,14rem)_1fr] items-center gap-2">
          <code className="truncate font-mono text-sm text-text">{name}</code>
          <Input
            aria-label={`Path parameter ${name}`}
            className="font-mono"
            spellCheck={false}
            value={values[name] ?? ''}
            onChange={(e) => onChange({ ...values, [name]: e.currentTarget.value })}
          />
        </div>
      ))}
      <p className="text-xs text-muted-text">
        Rows follow the <code className="font-mono">{'{name}'}</code> parts of the URL. Use{' '}
        <code className="font-mono">{'{{variables}}'}</code> from the environment or type a value.
      </p>
    </div>
  );
}
