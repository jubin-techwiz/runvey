import type { ApiSummary } from '@runvey/contracts';
import { ListFilter } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/EmptyState.tsx';
import { useHotkey } from '@/lib/hotkeys.ts';
import { cn } from '@/lib/utils.ts';
import { Badge } from '@/ui/badge.tsx';
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { MethodBadge } from './MethodBadge.tsx';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

// The endpoints of one API, filtered on the page (the list is loaded whole, up to 1000).
// j and k move between rows, Enter opens the one in focus.
export function EndpointTable({
  endpoints,
  total,
  activeId,
  onOpen,
}: {
  endpoints: readonly ApiSummary[];
  total: number;
  activeId: string | undefined;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [method, setMethod] = useState('');
  const rows = useRef<HTMLTableSectionElement>(null);

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of endpoints) counts.set(e.tag, (counts.get(e.tag) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [endpoints]);

  const needle = query.trim().toLowerCase();
  const shown = endpoints.filter(
    (e) =>
      (!tag || e.tag === tag) &&
      (!method || e.method === method) &&
      (!needle ||
        `${e.method} ${e.path} ${e.summary ?? ''} ${e.operationId ?? ''}`
          .toLowerCase()
          .includes(needle)),
  );

  const move = (step: 1 | -1) => {
    const buttons = [
      ...(rows.current?.querySelectorAll<HTMLButtonElement>('button[data-endpoint]') ?? []),
    ];
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = at === -1 ? (step === 1 ? 0 : buttons.length - 1) : at + step;
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  };
  useHotkey('j', () => move(1));
  useHotkey('k', () => move(-1));

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Filter endpoints"
          placeholder="Filter endpoints"
          className="w-60"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        <NativeSelect
          aria-label="Tag"
          className="w-44"
          value={tag}
          onChange={(e) => setTag(e.currentTarget.value)}
        >
          <option value="">All tags</option>
          {tags.map(([name, count]) => (
            <option key={name} value={name}>
              {name} ({count})
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Method"
          className="w-36"
          value={method}
          onChange={(e) => setMethod(e.currentTarget.value)}
        >
          <option value="">All methods</option>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </NativeSelect>
        <p className="ml-auto hidden items-center gap-1 text-xs text-muted-text md:flex">
          <Kbd>j</Kbd>/<Kbd>k</Kbd> to move, <Kbd>Enter</Kbd> to open
        </p>
      </div>
      {shown.length === 0 ? (
        <EmptyState
          icon={ListFilter}
          title="No matching endpoints"
          body="Change the filter or clear it."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table aria-label="Endpoints" className="w-full text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr className="border-b border-border">
                <th scope="col" className="px-3 py-2 font-medium">
                  Endpoint
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Summary
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Tag
                </th>
              </tr>
            </thead>
            <tbody ref={rows}>
              {shown.map((e) => (
                <tr
                  key={e.id}
                  className={cn(
                    'border-b border-border last:border-0 hover:bg-surface-hover/50',
                    e.id === activeId && 'bg-surface-hover',
                  )}
                >
                  <td className="px-3 py-1.5">
                    <button
                      type="button"
                      data-endpoint
                      aria-label={`${e.method} ${e.path}`}
                      aria-current={e.id === activeId ? 'true' : undefined}
                      onClick={() => onOpen(e.id)}
                      className="flex w-full items-center gap-2 rounded-sm py-0.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <MethodBadge method={e.method} />
                      <span className="break-all font-mono text-[13px] text-text">{e.path}</span>
                      {e.edited ? <Badge variant="outline">Edited</Badge> : null}
                    </button>
                  </td>
                  <td className="px-3 py-1.5 text-muted-text">{e.summary}</td>
                  <td className="px-3 py-1.5 text-muted-text">{e.tag}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > endpoints.length ? (
        <p className="text-xs text-muted-text">
          Showing the first {endpoints.length} of {total} endpoints. Filter to find the rest.
        </p>
      ) : null}
    </div>
  );
}
