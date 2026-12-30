import type { BrowserNetworkEntry } from '@runvey/contracts';
import { formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';

const cookieText = (c: BrowserNetworkEntry['cookies']) =>
  c && (c.sent.length > 0 || c.set.length > 0)
    ? [
        c.sent.length ? `Sent: ${c.sent.join(', ')}` : null,
        c.set.length ? `Set: ${c.set.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

// The requests the page made while the step ran. Bodies are cut at 50 KB and secrets hidden by
// the server; cookies are shown by name only, as they were stored.
export function NetworkTable({
  entries,
  dropped,
}: {
  entries: BrowserNetworkEntry[];
  dropped: number;
}) {
  if (entries.length === 0)
    return <p className="text-sm text-muted-text">No network calls were recorded.</p>;
  return (
    <div className="grid gap-2">
      <section
        aria-label="Network, scrolls sideways"
        // A keyboard can scroll it sideways on a narrow screen (WCAG 2.1.1).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus
        tabIndex={0}
        className="overflow-x-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <table aria-label="Network" className="w-full text-sm">
          <thead className="text-left text-xs text-muted-text">
            <tr>
              <th scope="col" className="py-1 pr-2 font-medium">
                Method
              </th>
              <th scope="col" className="py-1 pr-2 font-medium">
                URL
              </th>
              <th scope="col" className="py-1 pr-2 font-medium">
                Status
              </th>
              <th scope="col" className="py-1 pr-2 font-medium">
                Cookies
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Time
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: entries are in the order they happened
              <tr key={i} className="border-t border-border align-top">
                <td className="py-1.5 pr-2 font-mono text-xs">{e.method}</td>
                <td className="py-1.5 pr-2">
                  <span className="break-all font-mono text-xs">{e.url}</span>
                  {e.resourceType ? (
                    <span className="block text-xs text-muted-text">{e.resourceType}</span>
                  ) : null}
                </td>
                <td
                  className={cn(
                    'py-1.5 pr-2 font-mono text-xs',
                    e.status === undefined
                      ? 'text-muted-text'
                      : e.status >= 400
                        ? 'text-danger'
                        : 'text-text',
                  )}
                >
                  {e.status ?? 'No answer'}
                </td>
                <td className="py-1.5 pr-2 text-xs text-muted-text">{cookieText(e.cookies)}</td>
                <td className="py-1.5 text-right font-mono text-xs text-muted-text">
                  {formatDuration(Math.round(e.timeMs))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {dropped > 0 ? (
        <p className="text-xs text-muted-text">
          {dropped} more {dropped === 1 ? 'call was' : 'calls were'} not kept (over the step's
          limit).
        </p>
      ) : null}
    </div>
  );
}
