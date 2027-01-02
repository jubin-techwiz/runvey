import type { Assertion } from '@runvey/contracts';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { Button } from '@/ui/button.tsx';
import { AiError, AiFooter, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';

export type SuggestAssertionsProps = {
  stepRef: { testId: string; stepId: string | null };
  // The run whose response the suggestions come from; null before the step has run.
  runId: string | null;
  onSendOnce?: (() => void) | undefined;
};

export function describeAssertion(a: Assertion): string {
  if (a.type === 'status') return `status ${a.op === 'notEquals' ? 'is not' : 'is'} ${a.expected}`;
  if (a.type === 'contains') return `body contains "${a.expected}"`;
  const op = {
    exists: 'exists',
    equals: 'equals',
    notEquals: 'does not equal',
    matches: 'matches',
  }[a.op];
  return a.expected === undefined ? `${a.jsonPath} ${op}` : `${a.jsonPath} ${op} ${a.expected}`;
}

const NO_RESPONSE =
  "AI suggests assertions from a real response. This step hasn't run yet: send it once first.";

// "Suggest assertions" in a step's assertions: checks from the step's last real response, each
// ticked or not; only the ticked ones are added.
export function SuggestAssertions({
  stepRef,
  runId,
  onSendOnce,
  onAdd,
}: SuggestAssertionsProps & { onAdd: (assertions: Assertion[]) => void }) {
  const suggest = useAiAction('suggest-assertions');
  const status = useAiStatus();
  const [blocked, setBlocked] = useState(false);
  const [off, setOff] = useState<number[]>([]);

  const ask = (fresh = false) => {
    if (!runId) return;
    if (status.data && !status.data.available) return setBlocked(true);
    setBlocked(false);
    setOff([]);
    suggest.run({ stepRef, runId }, { fresh });
  };
  const items = suggest.data?.proposal.assertions ?? [];
  const ticked = items.filter((_, i) => !off.includes(i));

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!runId && onSendOnce ? (
          <Button type="button" size="sm" variant="outline" onClick={onSendOnce}>
            Send once
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!runId || suggest.isPending}
          onClick={() => ask()}
        >
          <Sparkles aria-hidden="true" />
          Suggest assertions
        </Button>
      </div>
      {!runId ? <p className="text-xs text-muted-text">{NO_RESPONSE}</p> : null}
      {blocked && status.data ? <AiUnavailable status={status.data} /> : null}
      {suggest.isPending ? <AiThinking onStop={suggest.stop} /> : null}
      {suggest.error ? <AiError error={suggest.error} onRetry={() => ask(true)} /> : null}
      {suggest.data && !suggest.isPending ? (
        <div className="grid gap-2 rounded-lg border border-border bg-surface p-3">
          <p className="text-xs text-muted-text">From the step's response in its last run.</p>
          {items.length === 0 ? (
            <p className="text-sm text-muted-text">No assertions to suggest for this response.</p>
          ) : (
            <fieldset className="grid gap-2">
              <legend className="mb-1 flex items-center gap-2 text-sm font-semibold text-text">
                <AiTag />
                Tick the ones to add
              </legend>
              {items.map((item, i) => (
                <label
                  key={describeAssertion(item.assertion)}
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-background p-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-primary"
                    checked={!off.includes(i)}
                    onChange={(e) =>
                      setOff((o) => (e.target.checked ? o.filter((x) => x !== i) : [...o, i]))
                    }
                  />
                  <span className="grid gap-0.5">
                    <span className="break-all font-mono text-xs text-text">
                      {describeAssertion(item.assertion)}
                    </span>
                    <span className="text-xs text-muted-text">{item.reason}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            {items.length ? (
              <Button
                type="button"
                size="sm"
                disabled={ticked.length === 0}
                onClick={() => {
                  onAdd(ticked.map((t) => t.assertion));
                  suggest.reset();
                }}
              >
                Add {ticked.length} {ticked.length === 1 ? 'assertion' : 'assertions'}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => ask(true)}>
              Ask again
            </Button>
          </div>
          <AiWarnings warnings={suggest.data.warnings} />
          <AiFooter data={suggest.data} />
        </div>
      ) : null}
    </div>
  );
}
