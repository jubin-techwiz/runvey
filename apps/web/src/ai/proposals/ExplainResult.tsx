import type { ExplainProposal, Run } from '@runvey/contracts';
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { SafeMarkdown } from '@/ai/SafeMarkdown.tsx';
import type { AiActionData, AiActionError } from '@/ai/use-ai-action.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { AiError, AiFooter, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';
import { type EditTarget, loggedStep, useApplyChange } from './apply-change.tsx';
import { ChangeSummary } from './ChangeSummary.tsx';

const CAUSES: Record<ExplainProposal['category'], string> = {
  test: 'the test',
  app: 'the app',
  environment: 'the environment',
  flaky: 'a flaky step',
  unknown: 'not clear yet',
};

type Saved = { index: number; version: number | null };

// "Explain this failure" on a run: why it failed, the evidence, and fixes an editor can apply.
export function ExplainResult({
  run,
  state,
  onAskAgain,
  onStop,
  canWrite,
  onRunAgain,
}: {
  run: Run;
  state: {
    data: AiActionData<'explain-failure'> | null;
    error: AiActionError | null;
    isPending: boolean;
  };
  onAskAgain: () => void;
  onStop: () => void;
  canWrite: boolean;
  onRunAgain: () => void;
}) {
  const headingId = useId();
  // Fixes change the run's own test; a suite's runs change their members, opened from the run.
  const target: EditTarget | null =
    run.kind === 'workflow' || run.kind === 'test-case' ? { kind: run.kind, id: run.refId } : null;
  const applier = useApplyChange(target);
  const [saved, setSaved] = useState<Saved | null>(null);

  if (state.isPending) return <AiThinking onStop={onStop} />;
  if (state.error) return <AiError error={state.error} onRetry={onAskAgain} />;
  if (!state.data) return null;
  const { proposal } = state.data;
  // Fixes of one answer never reorder: their position is their identity.
  const fixes = proposal.fixes.map((fix, at) => ({ fix, at, id: `fix-${at}` }));

  const apply = async (index: number) => {
    const change = proposal.fixes[index]?.change;
    const base = await applier.load();
    if (!change || !base) return;
    const result = await applier.apply(change, base, loggedStep(run.steps, change.stepId));
    if (result) setSaved({ index, version: 'version' in result ? result.version : null });
  };

  return (
    <section
      aria-labelledby={headingId}
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <AiTag />
        <h2 id={headingId} className="text-sm font-semibold text-text">
          Why it failed
        </h2>
        <span className="text-xs text-muted-text">Cause: {CAUSES[proposal.category]}</span>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onAskAgain}>
          Ask again
        </Button>
      </div>
      <SafeMarkdown text={proposal.summary} />
      {proposal.evidence.length ? (
        <div className="grid gap-1">
          <p className="text-xs font-semibold text-muted-text">Evidence</p>
          <ul className="list-disc pl-5 text-sm text-text">
            {proposal.evidence.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {proposal.fixes.length ? (
        <div className="grid gap-2">
          <p className="text-xs font-semibold text-muted-text">Suggested fixes</p>
          <ul className="grid gap-2">
            {fixes.map(({ fix, at: i, id }) => (
              <li
                key={id}
                className="grid gap-2 rounded-md border border-border bg-background p-3 text-sm"
              >
                <p className="text-text">{fix.description}</p>
                {fix.change ? (
                  <ChangeSummary
                    change={fix.change}
                    logged={loggedStep(run.steps, fix.change.stepId)}
                    testId={`fix-change-${i}`}
                  />
                ) : null}
                {fix.change && target ? (
                  saved?.index === i ? (
                    <div role="status" className="flex flex-wrap items-center gap-2">
                      <Check aria-hidden="true" className="size-4 text-success" />
                      <span>
                        {saved.version ? `Saved as version ${saved.version}.` : 'Saved the test.'}
                      </span>
                      <Button size="sm" variant="outline" onClick={onRunAgain}>
                        Run again
                      </Button>
                    </div>
                  ) : canWrite ? (
                    <div>
                      <Button
                        size="sm"
                        disabled={applier.busy || saved !== null}
                        onClick={() => void apply(i)}
                      >
                        Apply
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-text">Editors can apply fixes.</p>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormAlert message={applier.failure} />
      <AiWarnings warnings={state.data.warnings} />
      <AiFooter data={state.data} />
      {applier.dialog}
    </section>
  );
}
