import {
  type BrowserAction,
  type BrowserNetworkEntry,
  BrowserOperation,
  MAX_ACTIONS,
  MAX_VALUE_LENGTH,
  type RecordedEvent,
  type RecordingReview,
  type WorkflowStep,
} from '@runvey/contracts';
import { detectAssertions } from './assertion-detector.ts';
import { detectExtracts, isApiCall } from './extract-detector.ts';
import { detectVariables } from './variable-detector.ts';

// From a recording to a browser step, by rules (help: "Record a browser flow"):
//   - consecutive navigations are redirects: only the first is kept (replay follows redirects, and
//     redirect addresses often carry one-time codes);
//   - a click or fill followed by a navigation becomes that action plus waitForNavigation;
//   - the first click or fill after a waitForNavigation waits for its selector (pages render after
//     the route changes); after a click, the next click waits briefly (it may be in a menu that
//     just opened);
//   - a choice in an overlay (Material/CDK, MUI, Radix, Bootstrap, Ant, ARIA listbox/menu) waits for
//     the panel, then clicks the option inside it; the click after it waits for the form to enable
//     the button, and is skipped if it never does;
//   - a click that sent the app's own POST/PUT/PATCH/DELETE waits for that response;
//   - removed events and accidental double clicks are left out.

type BrowserStep = Extract<WorkflowStep, { type: 'browser' }>;

export const OVERLAY_PANELS =
  '.mat-mdc-select-panel, .mat-select-panel, .mat-mdc-autocomplete-panel, .mat-autocomplete-panel, ' +
  '.mat-mdc-menu-panel, .mat-menu-panel, .MuiMenu-paper, .MuiAutocomplete-popper, .MuiPopover-paper, ' +
  '[data-radix-popper-content-wrapper], [data-floating-ui-portal], .dropdown-menu.show, ' +
  '.ant-select-dropdown, .ant-dropdown, [role="listbox"]:not(select), [role="menu"]';

// The panels an overlay option is scoped to (the ARIA ones are too broad to scope by).
const SCOPING_PANELS = OVERLAY_PANELS.split(', ').filter((p) => !p.startsWith('[role='));

const OVERLAY_OPTION =
  /^(mat-option|mat-menu-item|mat-list-option|mat-autocomplete-option|\[role="option"\]|\[role="menuitem"\]|\[role="treeitem"\]|\.MuiMenuItem-root|\.MuiAutocomplete-option|li\.ant-select-item)/;
// Notices that appear only when something changed, and go away by themselves.
const TOAST =
  /#toast|\.toastr|ngx-toastr|snack.?bar|mat-snack|toast-(success|error|warning|info)|\[role="status"\]/i;
// Elements in a table or list row may be hidden until the row is hovered; click() hovers it.
const IN_ROW = /^(tr|li|dd|dt)[^ ]*:has-text\(/;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// A request this soon after a click was sent by it.
const CAUSED_WITHIN_MS = 2500;
const DOUBLE_CLICK_MS = 500;
// A click this close to the navigations on both sides was on a page that was still redirecting.
const REDIRECTING_MS = 500;

const isOverlayOption = (selector?: string) => !!selector && OVERLAY_OPTION.test(selector.trim());
const scopeToPanel = (selector: string) => SCOPING_PANELS.map((p) => `${p} ${selector}`).join(', ');
const visibility = (selector: string) => (IN_ROW.test(selector.trim()) ? 'attached' : 'visible');

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};
const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

// The variable a password field's value becomes: the same value is the same variable.
export function passwordNames(
  events: RecordedEvent[],
  passwords: ReadonlyMap<number, string>,
): Map<number, string> {
  const byValue = new Map<string, string>();
  const out = new Map<number, string>();
  for (const event of events) {
    const value = passwords.get(event.seq);
    if (value === undefined) continue;
    let name = byValue.get(value);
    if (!name) {
      name = byValue.size === 0 ? 'password' : `password${byValue.size + 1}`;
      byValue.set(value, name);
    }
    out.set(event.seq, name);
  }
  return out;
}

// Each mutating request of the app's own, given to the one click closest before it.
function causedBy(
  events: RecordedEvent[],
  network: readonly BrowserNetworkEntry[],
): Map<RecordedEvent, BrowserNetworkEntry> {
  const owner = new Map<RecordedEvent, BrowserNetworkEntry>();
  for (const entry of network) {
    if (!MUTATING.has(entry.method.toUpperCase())) continue;
    let best: RecordedEvent | undefined;
    for (const event of events) {
      if (event.type !== 'click' || originOf(entry.url) !== originOf(event.url)) continue;
      const delta = entry.startedAt - event.at;
      if (delta < 0 || delta > CAUSED_WITHIN_MS) continue;
      if (!best || delta < entry.startedAt - best.at) best = event;
    }
    if (best && !owner.has(best)) owner.set(best, entry);
  }
  return owner;
}

export function generateBrowserStep(
  recorded: RecordedEvent[],
  startUrl: string,
  opts: {
    network?: readonly BrowserNetworkEntry[];
    // Values typed into password fields, by event seq (held by the recorder, never sent out).
    passwords?: ReadonlyMap<number, string>;
    name?: string;
    // Told what was cut to fit a step's limits.
    warnings?: string[];
  } = {},
): BrowserStep {
  const events = recorded.filter((e) => !e.removed);
  const secretOf = passwordNames(events, opts.passwords ?? new Map());
  const caused = causedBy(events, opts.network ?? []);
  const actions: BrowserAction[] = [];

  const fallbacks = (e: RecordedEvent) =>
    e.fallbackSelectors?.length ? { fallbackSelectors: e.fallbackSelectors.slice(0, 4) } : {};
  // The person's pause before this action, replayed by natural pacing.
  const pause = (e: RecordedEvent, prev?: RecordedEvent) => {
    const gap = prev ? e.at - prev.at : 0;
    return gap > 0 ? { pauseBeforeMs: Math.min(Math.max(Math.round(gap), 300), 5000) } : {};
  };
  const typedValue = (e: RecordedEvent) => {
    const secret = secretOf.get(e.seq);
    return secret ? `{{${secret}}}` : (e.value ?? '');
  };
  const responseWait = (e: RecordedEvent, timeoutMs?: number) => {
    const entry = caused.get(e);
    if (!entry) return {};
    return {
      awaitResponse: `${entry.method.toUpperCase()} ${pathOf(entry.url)}`,
      timeoutMs: Math.max(timeoutMs ?? 0, 30_000, Math.round(entry.timeMs * 3)),
    };
  };

  if (events[0]?.type !== 'navigate')
    actions.push({ type: 'navigate', url: startUrl, waitUntil: 'load' });

  let afterOverlayChoice = false;
  for (let i = 0; i < events.length; i++) {
    const event = events[i] as RecordedEvent;
    const prev = events[i - 1];
    const next = events[i + 1];
    const nextIsNavigation = next?.type === 'navigate';
    const last = actions.at(-1);
    const afterNavigation = last?.type === 'waitForNavigation';

    switch (event.type) {
      case 'navigate':
        if (last?.type === 'navigate' || last?.type === 'waitForNavigation') break; // a redirect
        actions.push({ type: 'navigate', url: event.url, waitUntil: 'load' });
        break;

      case 'click': {
        const selector = event.selector;
        if (!selector) break;
        const gap = prev ? event.at - prev.at : Number.POSITIVE_INFINITY;
        if (
          prev?.type === 'click' &&
          prev.selector === selector &&
          gap >= 0 &&
          gap < DOUBLE_CLICK_MS
        ) {
          break;
        }
        // navigate → click → navigate in quick succession: the click landed on a page that was
        // redirecting, and replay's navigate follows the redirect anyway.
        if (
          last?.type === 'navigate' &&
          nextIsNavigation &&
          prev?.type === 'navigate' &&
          gap < REDIRECTING_MS &&
          (next as RecordedEvent).at - event.at < REDIRECTING_MS
        ) {
          i++;
          break;
        }

        if (isOverlayOption(selector)) {
          // A second choice in a row (a dependent dropdown) gives the app a moment to open it.
          if (afterOverlayChoice) actions.push({ type: 'waitForTimeout', ms: 1000 });
          actions.push({
            type: 'waitForSelector',
            selector: OVERLAY_PANELS,
            state: 'visible',
            timeoutMs: afterOverlayChoice ? 15_000 : 8000,
          });
          const scoped = scopeToPanel(selector);
          actions.push({
            type: 'waitForSelector',
            selector: scoped,
            state: 'visible',
            timeoutMs: 5000,
          });
          actions.push({
            type: 'click',
            selector: scoped,
            // Scoping can miss a panel class this app uses: the plain selector comes first.
            fallbackSelectors: [selector, ...(event.fallbackSelectors ?? [])].slice(0, 5),
            ...pause(event, prev),
            ...responseWait(event),
          });
          afterOverlayChoice = !nextIsNavigation;
        } else if (afterOverlayChoice) {
          // The save after a choice: wait for the form to enable it; skip it if it never does.
          actions.push({
            type: 'waitForSelector',
            selector,
            ...fallbacks(event),
            state: visibility(selector),
            timeoutMs: 15_000,
          });
          actions.push({
            type: 'click',
            selector,
            ...fallbacks(event),
            ...pause(event, prev),
            skipIfDisabled: true,
            timeoutMs: 15_000,
            ...responseWait(event, 15_000),
          });
          afterOverlayChoice = false;
        } else {
          if (afterNavigation) {
            actions.push({
              type: 'waitForSelector',
              selector,
              ...fallbacks(event),
              state: visibility(selector),
              timeoutMs: 30_000,
            });
          } else if (last?.type === 'click') {
            const toast = TOAST.test(selector);
            actions.push({
              type: 'waitForSelector',
              selector,
              ...fallbacks(event),
              state: visibility(selector),
              timeoutMs: toast ? 3000 : 8000,
              ...(toast ? { optional: true } : {}),
            });
          }
          actions.push({
            type: 'click',
            selector,
            ...fallbacks(event),
            ...pause(event, prev),
            ...responseWait(event),
          });
        }
        if (nextIsNavigation) {
          actions.push({ type: 'waitForNavigation', waitUntil: 'load' });
          i++;
          afterOverlayChoice = false;
        }
        break;
      }

      case 'fill': {
        if (!event.selector || event.value === undefined) break;
        if (afterNavigation) {
          actions.push({
            type: 'waitForSelector',
            selector: event.selector,
            ...fallbacks(event),
            state: 'visible',
            timeoutMs: 30_000,
          });
        }
        // Typed key by key when an autocomplete option follows, so its filter runs.
        actions.push({
          type: isOverlayOption(next?.selector) ? 'type' : 'fill',
          selector: event.selector,
          ...fallbacks(event),
          ...pause(event, prev),
          value: typedValue(event),
        });
        if (nextIsNavigation) {
          actions.push({ type: 'waitForNavigation', waitUntil: 'load' });
          i++;
        }
        break;
      }

      case 'type':
      case 'select':
        if (event.selector && event.value !== undefined) {
          actions.push({
            type: event.type,
            selector: event.selector,
            ...fallbacks(event),
            ...pause(event, prev),
            value: typedValue(event),
          });
        }
        break;

      case 'check':
      case 'uncheck':
        if (event.selector) {
          actions.push({
            type: event.type,
            selector: event.selector,
            ...fallbacks(event),
            ...pause(event, prev),
          });
        }
        break;
    }
  }

  return {
    id: 'recorded',
    name: opts.name ?? 'Recorded browser flow',
    type: 'browser',
    enabled: true,
    continueOnFailure: false,
    browser: BrowserOperation.parse({ actions: fitted(actions, opts.warnings), extracts: [] }),
  };
}

// A recording can hold more than a step may (1000 events, values up to 100,000 characters), so
// the step keeps what fits and the review says what was cut.
function fitted(actions: BrowserAction[], warnings: string[] = []): BrowserAction[] {
  const kept = actions.slice(0, MAX_ACTIONS);
  if (actions.length > MAX_ACTIONS)
    warnings.push(
      `This recording made ${actions.length} actions; the step keeps the first ${MAX_ACTIONS} actions. Record the rest as another step.`,
    );
  let cut = false;
  const out = kept.map((a) => {
    if ('value' in a && typeof a.value === 'string' && a.value.length > MAX_VALUE_LENGTH) {
      cut = true;
      return { ...a, value: a.value.slice(0, MAX_VALUE_LENGTH) };
    }
    return a;
  });
  if (cut)
    warnings.push(
      `A typed value was longer than ${MAX_VALUE_LENGTH.toLocaleString('en-US')} characters, so the step types only the first ${MAX_VALUE_LENGTH.toLocaleString('en-US')}.`,
    );
  return out;
}

// The whole review: the step, plus each proposal for the person to keep or drop.
export function buildRecordingReview(input: {
  recording: { startUrl: string; events: RecordedEvent[] };
  passwords: ReadonlyMap<number, string>;
  network: readonly BrowserNetworkEntry[];
}): RecordingReview {
  const { recording, passwords, network } = input;
  const warnings: string[] = [];
  const step = generateBrowserStep(recording.events, recording.startUrl, {
    network,
    passwords,
    warnings,
  });
  const pages = recording.events.filter((e) => e.type === 'navigate').map((e) => e.url);
  return {
    step,
    variables: detectVariables(step.browser.actions),
    extracts: detectExtracts(network, pages),
    assertions: detectAssertions(step.browser.actions, network),
    apiCalls: network.filter(isApiCall).length,
    ...(warnings.length ? { warnings } : {}),
  };
}
