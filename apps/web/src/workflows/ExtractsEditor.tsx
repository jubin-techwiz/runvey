import type { Extract as ExtractRule } from '@runvey/contracts';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';

// Save values from this step's response as variables for the steps after it.
export function ExtractsEditor({
  value,
  onChange,
  lastValues,
}: {
  value: ExtractRule[];
  onChange: (next: ExtractRule[]) => void;
  // What the last run saved, by variable.
  lastValues?: Record<string, string> | undefined;
}) {
  const set = (i: number, patch: Partial<ExtractRule>) =>
    onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const last = Object.entries(lastValues ?? {});
  return (
    <div className="@container grid gap-2">
      {value.length > 0 ? (
        <div className="hidden grid-cols-[1fr_1fr_2.25rem] gap-2 text-xs text-muted-text @md:grid">
          <span>Save as variable</span>
          <span>From JSONPath</span>
        </div>
      ) : null}
      {value.map((row, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
          key={i}
          className="grid grid-cols-1 gap-2 @md:grid-cols-[1fr_1fr_2.25rem]"
        >
          <Input
            aria-label={`Extract ${i + 1} variable`}
            className="font-mono"
            spellCheck={false}
            placeholder="orderId"
            value={row.variable}
            onChange={(e) => set(i, { variable: e.currentTarget.value })}
          />
          <Input
            aria-label={`Extract ${i + 1} JSONPath`}
            className="font-mono"
            spellCheck={false}
            placeholder="$.id"
            value={row.jsonPath}
            onChange={(e) => set(i, { jsonPath: e.currentTarget.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove extract ${i + 1}`}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...value, { variable: '', jsonPath: '' }])}
        >
          <Plus aria-hidden="true" />
          Add extract
        </Button>
      </div>
      <p className="text-xs text-muted-text">
        Later steps use them as <code className="font-mono">{'{{name}}'}</code>.
        {last.length > 0 ? (
          <>
            {' '}
            Last run:{' '}
            {last.map(([k, v], i) => (
              <span key={k}>
                {i > 0 ? ', ' : ''}
                <code className="font-mono">
                  {k} = {v}
                </code>
              </span>
            ))}
          </>
        ) : null}
      </p>
    </div>
  );
}
