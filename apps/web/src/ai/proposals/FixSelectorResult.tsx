import type { BrowserActionLog, Run, RunStep } from '@runvey/contracts';
import { Check } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { AiError, AiFooter, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';
import { useApplyChange } from './apply-change.tsx';

// "Fix with AI" on a failed browser action: other selectors for the element, from the page as it
// was when the action failed. The chosen one becomes the selector; the old one a fallback.
export function FixSelectorResult({
  run,
  step,
  log,
  workflowId,
  parentIndex,
  onRunAgain,
  onClose,
}: {
  run: Run;
  step: RunStep;
  log: BrowserActionLog;
  // The workflow the step belongs to (a nested workflow's own, for its steps).
  workflowId: string;
  // For a step of a nested workflow: the index of the run's step that ran it.
  parentIndex?: number | undefined;
  onRunAgain: (() => void) | undefined;
  onClose: () => void;
}) {
  const fix = useAiAction('fix-selector');
  const applier = useApplyChange({ kind: 'workflow', id: workflowId });
  const name = useId();
  const [chosen, setChosen] = useState(0);
  const [version, setVersion] = useState<number | null>(null);
  const subject = {
    runId: run.id,
    ...(parentIndex !== undefined ? { parentIndex } : {}),
    stepIndex: step.index,
    actionIndex: log.index,
  };
  const ask = (fresh = false) => {
    setChosen(0);
    setVersion(null);
    fix.run(subject, { fresh });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: ask once per opened action.
  useEffect(() => ask(), [run.id, step.index, log.index]);

  const candidates = fix.data?.proposal.candidates ?? [];
  const use = async () => {
    const candidate = candidates[chosen];
    if (!candidate || step.stepId === null) return;
    const base = await applier.load();
    if (!base) return;
    const saved = await applier.apply(
      {
        kind: 'selector',
        stepId: step.stepId,
        actionIndex: log.index,
        selector: candidate.selector,
      },
      base,
      step,
    );
    if (saved && 'version' in saved) setVersion(saved.version);
  };

  return (
    <fieldset className="grid gap-3 rounded-lg border border-border bg-surface p-4">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold text-text">
        <AiTag />
        Other ways to find the element of action {log.index + 1}
      </legend>
      {fix.isPending ? (
        <AiThinking onStop={fix.stop} />
      ) : fix.error ? (
        <AiError error={fix.error} onRetry={() => ask(true)} />
      ) : fix.data ? (
        <>
          <p className="text-xs text-muted-text">
            From the page as it was when the action failed. The first one is the most likely to keep
            working.
          </p>
          <div className="grid gap-2">
            {candidates.map((c, i) => (
              <label
                key={c.selector}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-background p-2 text-sm has-[:checked]:border-primary"
              >
                <input
                  type="radio"
                  name={name}
                  className="mt-1 size-4 accent-primary"
                  checked={chosen === i}
                  disabled={version !== null}
                  onChange={() => setChosen(i)}
                />
                <span className="grid gap-0.5">
                  <span className="break-all font-mono text-xs text-text">{c.selector}</span>
                  <span className="text-xs text-muted-text">{c.reason}</span>
                </span>
              </label>
            ))}
          </div>
          {version === null ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={applier.busy} onClick={() => void use()}>
                Use this selector
              </Button>
              <span className="text-xs text-muted-text">The old one becomes a fallback.</span>
              <div className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => ask(true)}>
                Ask again
              </Button>
              <Button size="sm" variant="ghost" onClick={onClose}>
                Close
              </Button>
            </div>
          ) : (
            <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
              <Check aria-hidden="true" className="size-4 text-success" />
              <span>Saved as version {version}.</span>
              {onRunAgain ? (
                <Button size="sm" variant="outline" onClick={onRunAgain}>
                  Run again
                </Button>
              ) : null}
            </div>
          )}
          <FormAlert message={applier.failure} />
          <AiWarnings warnings={fix.data.warnings} />
          <AiFooter data={fix.data} />
        </>
      ) : null}
      {applier.dialog}
    </fieldset>
  );
}
