import type { ApiDraftHost } from '@runvey/contracts';

// The hosts the flow called: the primary one (the environment's base URL) is always kept; each
// other one can be kept, with its own {{baseUrlN}} variable.
export function HostsPanel({
  hosts,
  selected,
  onSelect,
}: {
  hosts: ApiDraftHost[];
  selected: string[];
  onSelect: (origin: string, keep: boolean) => void;
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">Hosts</legend>
      {hosts.map((h) => (
        <label key={h.origin} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={`Keep calls to ${h.origin}`}
            checked={h.variable ? selected.includes(h.origin) : true}
            disabled={!h.variable}
            onChange={(e) => onSelect(h.origin, e.currentTarget.checked)}
          />
          <span className="font-mono text-xs">{h.origin}</span>
          <span className="text-xs text-muted-text">
            {h.calls} {h.calls === 1 ? 'call' : 'calls'} ·{' '}
            {h.variable ? `as {{${h.variable}}}` : "the environment's base URL"}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
