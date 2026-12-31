import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import type { Pair } from './request-draft.ts';

// Name and value rows, in order and with blanks kept while you type: query parameters, headers
// and form fields.
export function PairRows({
  label,
  rows,
  onChange,
}: {
  label: 'Query parameter' | 'Header' | 'Field';
  rows: Pair[];
  onChange: (rows: Pair[]) => void;
}) {
  const set = (i: number, patch: Partial<Pair>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="grid gap-2">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
        <div key={i} className="flex gap-2">
          <Input
            aria-label={`${label} ${i + 1} name`}
            className="font-mono"
            value={row.name}
            onChange={(e) => set(i, { name: e.currentTarget.value })}
          />
          <Input
            aria-label={`${label} ${i + 1} value`}
            className="font-mono"
            value={row.value}
            onChange={(e) => set(i, { value: e.currentTarget.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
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
          onClick={() => onChange([...rows, { name: '', value: '' }])}
        >
          <Plus aria-hidden="true" />
          Add {label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}
