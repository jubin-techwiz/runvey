import type { RecordedEvent } from '@runvey/contracts';
import type { CaptureAction } from './build-draft.ts';

// The labels a recording's actions get in a draft, which groups calls under them. A typed or chosen
// value is never part of a label (it can be a password), and a navigation shows its path only (a
// query string can carry a token).

const MAX_LABEL = 60;

export function describeSelector(selector = ''): string {
  const text =
    /(?:^text=|:has-text\(|:text\(|\btext\(\))\s*["']?([^"')\]]{1,80})["']?/i.exec(selector)?.[1] ??
    /\[(?:aria-label|title|placeholder|name|data-testid|data-test|data-qa)=["']?([^"'\]]{1,80})["']?\]/i.exec(
      selector,
    )?.[1] ??
    /^#([\w-]{1,60})$/.exec(selector)?.[1];
  const shown = (text ?? selector).trim();
  if (!shown) return 'the page';
  return text ? `“${shown}”` : shown.slice(0, 40);
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url.slice(0, 40);
  }
};

const VERB: Record<Exclude<RecordedEvent['type'], 'navigate'>, string> = {
  click: 'Click',
  fill: 'Fill',
  type: 'Fill',
  select: 'Choose in',
  check: 'Tick',
  uncheck: 'Untick',
};

export function describeEvent(e: RecordedEvent): string {
  const label =
    e.type === 'navigate'
      ? `Open ${pathOf(e.url)}`
      : `${VERB[e.type]} ${describeSelector(e.selector)}`;
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

// The recording's events that were not removed, as the actions calls are grouped under.
export const eventsToActions = (events: RecordedEvent[]): CaptureAction[] =>
  events
    .filter((e) => !e.removed)
    .map((e) => ({ key: String(e.seq), label: describeEvent(e), at: e.at }));
