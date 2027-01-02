import type { BrowserAction, ImproveEdit } from '@runvey/contracts';
import { Check, Sparkles } from 'lucide-react';
import { type Dispatch, useId, useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import {
  aiSuggestionsStale,
  bakedDraft,
  type ReviewAction,
  type ReviewState,
} from '@/recorder/review/review-state.ts';
import { Button } from '@/ui/button.tsx';
import { AiError, AiFooter, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';

const nums = (indexes: number[]) => {
  const n = indexes.map((i) => i + 1);
  return n.length === 1 ? String(n[0]) : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
};
const plural = (indexes: number[]) => (indexes.length === 1 ? 'action' : 'actions');

function summary(a: BrowserAction | undefined): string {
  if (!a) return '';
  const target =
    'selector' in a ? a.selector : 'url' in a ? a.url : 'urlContains' in a ? a.urlContains : '';
  return target ? `${a.type} ${target}` : a.type;
}

export function editTitle(e: ImproveEdit): string {
  switch (e.kind) {
    case 'remove':
      return `Remove ${plural(e.indexes)} ${nums(e.indexes)}`;
    case 'merge':
      return `Merge actions ${nums(e.indexes)}`;
    case 'replace-selector':
      return `Use ${e.selector} for action ${e.index + 1}`;
    case 'add-action': {
      const a = e.action;
      const what =
        a.type === 'waitForSelector'
          ? `a wait for ${a.selector}`
          : a.type === 'waitForResponse'
            ? `a wait for the response from ${a.urlContains}`
            : `a ${a.ms} ms wait`;
      return `Add ${what} after action ${e.after + 1}`;
    }
  }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// "Improve with AI" on the recorder's Save stage: edits to the recorded actions, each accepted or
// dismissed on its own. Nothing changes until Accept.
export function ImproveSuggestions({
  state,
  dispatch,
  recordingId,
}: {
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  recordingId: string;
}) {
  const improve = useAiAction('improve-recording');
  const status = useAiStatus();
  const headingId = useId();
  const [blocked, setBlocked] = useState(false);
  // Suggestions handled so far, by their position in the answer.
  const [handled, setHandled] = useState<number[]>([]);
  const [accepted, setAccepted] = useState<string | null>(null);

  const ask = (fresh = false) => {
    if (status.data && !status.data.available) return setBlocked(true);
    setBlocked(false);
    setHandled([]);
    setAccepted(null);
    const sent = bakedDraft(state).actions;
    dispatch({ type: 'aiSent', sent });
    improve.run({ recordingId, actions: sent.map((a) => a.action) }, { fresh });
  };

  const edits = improve.data?.proposal.edits ?? [];
  const sent = state.ai?.sent ?? [];
  const stale = state.ai !== null && aiSuggestionsStale(state, sent);
  const left = edits.length - handled.length;

  return (
    <div className="grid gap-3">
      <div>
        <Button variant="outline" onClick={() => ask()} disabled={improve.isPending}>
          <Sparkles aria-hidden="true" />
          Improve with AI
        </Button>
      </div>
      {blocked && status.data ? <AiUnavailable status={status.data} /> : null}
      {improve.isPending ? <AiThinking onStop={improve.stop} /> : null}
      {improve.error ? <AiError error={improve.error} onRetry={() => ask(true)} /> : null}
      {improve.data && !improve.isPending ? (
        <section
          aria-labelledby={headingId}
          className="grid gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <AiTag />
            <h3 id={headingId} className="text-sm font-semibold text-text">
              AI suggestions
            </h3>
            <span className="text-xs text-muted-text">
              {left} of {edits.length} left
            </span>
            <div className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => ask(true)}>
              Ask again
            </Button>
          </div>
          {edits.length === 0 ? (
            <p className="text-sm text-muted-text">
              No changes to suggest. The recording looks tidy.
            </p>
          ) : null}
          {stale ? (
            <p role="status" className="text-sm text-warning">
              You changed the actions after these came back, so they can't be applied. Ask again to
              get new ones.
            </p>
          ) : null}
          <ul aria-labelledby={headingId} className="grid gap-2">
            {edits.map((e, i) =>
              handled.includes(i) ? null : (
                <li
                  key={`${e.kind}-${editTitle(e)}`}
                  className="flex flex-wrap items-start gap-3 rounded-md border border-border bg-background p-3 text-sm"
                >
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="font-medium text-text">{editTitle(e)}</p>
                    <p className="text-muted-text">{e.why}</p>
                    {'indexes' in e ? (
                      <p className="break-all font-mono text-xs text-muted-text">
                        {e.indexes.map((x) => summary(sent[x]?.action)).join(' · ')}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={stale}
                      onClick={() => {
                        dispatch({ type: 'aiEdit', edit: e });
                        setHandled((h) => [...h, i]);
                        setAccepted(editTitle(e));
                      }}
                    >
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setHandled((h) => [...h, i])}
                    >
                      Dismiss
                    </Button>
                  </div>
                </li>
              ),
            )}
          </ul>
          {accepted ? (
            <p role="status" className="flex items-center gap-2 text-sm text-text">
              <Check aria-hidden="true" className="size-4 text-success" />
              Accepted: {lowerFirst(accepted)}.
            </p>
          ) : null}
          <AiWarnings warnings={improve.data.warnings} />
          <AiFooter data={improve.data} />
        </section>
      ) : null}
    </div>
  );
}
