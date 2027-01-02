import { display, type StructuralChange } from './diff-lib.ts';

const KIND: Record<StructuralChange['kind'], { label: string; tone: string }> = {
  added: { label: 'Added', tone: 'text-success' },
  removed: { label: 'Removed', tone: 'text-danger' },
  changed: { label: 'Changed', tone: 'text-warning' },
};

// Each difference by JSON path, with what it was and what it is.
export function StructuralList({ changes }: { changes: StructuralChange[] }) {
  if (changes.length === 0) return <p className="text-sm text-muted-text">No differences</p>;
  return (
    <ul
      aria-label="Differences"
      className="grid divide-y divide-border rounded-md border border-border"
    >
      {changes.map((c) => (
        <li
          key={c.path}
          className="grid gap-1 px-3 py-2 text-sm sm:grid-cols-[minmax(10rem,1fr)_6rem_2fr]"
        >
          <code className="break-all font-mono text-text">{c.path}</code>
          <span className={`text-xs font-medium ${KIND[c.kind].tone}`}>{KIND[c.kind].label}</span>
          <span className="break-all font-mono text-xs text-muted-text">
            {c.kind === 'changed'
              ? `${display(c.before)}→${display(c.after)}`
              : display(c.kind === 'added' ? c.after : c.before)}
          </span>
        </li>
      ))}
    </ul>
  );
}
