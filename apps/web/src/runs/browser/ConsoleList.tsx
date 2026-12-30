import type { BrowserConsoleEntry } from '@runvey/contracts';
import { cn } from '@/lib/utils.ts';

const TONES: Record<BrowserConsoleEntry['level'], string> = {
  error: 'text-danger',
  warn: 'text-warning',
  info: 'text-text',
  log: 'text-text',
  debug: 'text-muted-text',
};

// What the page wrote to its console, and the step's own warnings first.
export function ConsoleList({
  entries,
  warnings,
}: {
  entries: BrowserConsoleEntry[];
  warnings: string[];
}) {
  if (entries.length === 0 && warnings.length === 0)
    return <p className="text-sm text-muted-text">Nothing was logged.</p>;
  return (
    <ol aria-label="Console" className="grid gap-1 font-mono text-xs">
      {warnings.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no id
        <li key={`w${i}`} className="text-warning">
          <span className="mr-2 uppercase">runvey</span>
          {w}
        </li>
      ))}
      {entries.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no id
        <li key={i} className={cn('break-all', TONES[e.level])}>
          <span className="mr-2 inline-block w-12 uppercase text-muted-text">{e.level}</span>
          {e.text}
        </li>
      ))}
    </ol>
  );
}
