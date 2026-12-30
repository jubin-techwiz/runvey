import type { BrowserActionLog } from '@runvey/contracts';
import { Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';
import { ACTION_LABELS } from '@/workflows/browser/browser-draft.ts';
import { RunStatus } from '../status.tsx';

export const healed = (a: BrowserActionLog) =>
  a.usedSelector !== undefined && a.selector !== undefined && a.usedSelector !== a.selector;

// Every action of a browser step with its outcome. The failing action's row takes focus, so a
// keyboard or screen-reader user lands on why the step failed.
export function ActionsTable({
  actions,
  onShowScreenshot,
  fallbackAction,
}: {
  actions: BrowserActionLog[];
  onShowScreenshot: (n: number) => void;
  // What a row whose fallback selector was used offers: "Use this selector" or "Open workflow".
  fallbackAction: (a: BrowserActionLog) => ReactNode;
}) {
  const failingRef = useRef<HTMLTableRowElement | null>(null);
  const failing = actions.find((a) => a.status === 'failed');
  useEffect(() => {
    failingRef.current?.focus();
  }, []);
  if (actions.length === 0)
    return <p className="text-sm text-muted-text">No actions ran in this step.</p>;
  return (
    <section
      aria-label="Actions, scrolls sideways"
      // A keyboard can scroll it sideways on a narrow screen (WCAG 2.1.1).
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus
      tabIndex={0}
      className="overflow-x-auto rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <table aria-label="Actions" className="w-full text-sm">
        <thead className="text-left text-xs text-muted-text">
          <tr>
            <th scope="col" className="w-8 py-1 pr-2 font-medium">
              #
            </th>
            <th scope="col" className="py-1 pr-2 font-medium">
              Status
            </th>
            <th scope="col" className="py-1 pr-2 font-medium">
              Action
            </th>
            <th scope="col" className="py-1 pr-2 font-medium">
              Selector
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              Time
            </th>
          </tr>
        </thead>
        <tbody>
          {actions.map((a) => {
            const isFailing = a === failing;
            return (
              <tr
                key={a.index}
                ref={isFailing ? failingRef : undefined}
                tabIndex={isFailing ? -1 : undefined}
                className={cn(
                  'border-t border-border align-top outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  isFailing && 'bg-surface',
                )}
              >
                <td className="py-2 pr-2 font-mono text-xs text-muted-text">{a.index + 1}</td>
                <td className="py-2 pr-2">
                  <RunStatus status={a.status} />
                </td>
                <td className={cn('py-2 pr-2', isFailing && 'font-semibold')}>
                  {ACTION_LABELS[a.type]}
                </td>
                <td className="grid gap-1 py-2 pr-2">
                  {a.selector ? (
                    <span
                      className={cn(
                        'break-all font-mono text-xs',
                        healed(a) && 'text-muted-text line-through',
                      )}
                    >
                      {a.selector}
                    </span>
                  ) : null}
                  {healed(a) ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="rounded-sm border border-warning px-1.5 text-xs text-warning">
                        Fallback used
                      </span>
                      <span className="break-all font-mono text-xs">{a.usedSelector}</span>
                      {fallbackAction(a)}
                    </span>
                  ) : null}
                  {a.error ? <span className="text-xs text-danger">{a.error}</span> : null}
                  {a.detail && !healed(a) ? (
                    <span className="text-xs text-muted-text">{a.detail}</span>
                  ) : null}
                  {isFailing ? (
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-text">
                      {a.attempts && a.attempts > 1 ? (
                        <span>Tried the selectors {a.attempts} times.</span>
                      ) : null}
                      {a.screenshot ? (
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs"
                          onClick={() => onShowScreenshot(a.screenshot as number)}
                        >
                          See screenshot
                        </Button>
                      ) : null}
                      <ComingSoonAction label="Fix with AI" icon={Sparkles} />
                    </span>
                  ) : null}
                </td>
                <td className="py-2 text-right font-mono text-xs text-muted-text">
                  {a.status === 'skipped' ? '' : formatDuration(a.durationMs)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
