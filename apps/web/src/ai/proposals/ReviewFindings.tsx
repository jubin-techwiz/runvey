import type { ReviewProposal } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { cn } from '@/lib/utils.ts';
import { AiError, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';

const SEVERITY: Record<ReviewProposal['findings'][number]['severity'], string> = {
  error: 'Error',
  warn: 'Warning',
  info: 'Info',
};
const TONE = {
  error: 'border-danger text-danger',
  warn: 'border-warning text-warning',
  info: 'border-border text-muted-text',
};

// "Review this workflow" in the ✦ panel: findings about one version, each linked to its step.
export function ReviewFindings({
  workflowId,
  version,
  stepNumbers,
}: {
  workflowId: string;
  version: number;
  // Step ids to their position (1-based), for "Go to step N".
  stepNumbers: Record<string, number>;
}) {
  const review = useAiAction('review-workflow');
  const provider = useAiStatus().data?.provider;
  const ask = (fresh = false) => review.run({ workflowId, version }, { fresh });
  // biome-ignore lint/correctness/useExhaustiveDependencies: ask once per version.
  useEffect(() => ask(), [workflowId, version]);

  const findings = review.data?.proposal.findings ?? [];
  return (
    <section aria-label="Review this workflow" className="grid gap-3 overflow-y-auto px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold text-text">Review this workflow</h3>
        <AiTag />
      </div>
      {review.isPending ? <AiThinking onStop={review.stop} /> : null}
      {review.error ? <AiError error={review.error} onRetry={() => ask(true)} /> : null}
      {review.data && !review.isPending ? (
        <>
          {findings.length === 0 ? (
            <p className="text-sm text-muted-text">Nothing to flag in this version.</p>
          ) : (
            <ul aria-label="Findings" className="grid gap-2">
              {findings.map((f) => {
                const n = f.stepId ? stepNumbers[f.stepId] : undefined;
                return (
                  <li
                    key={`${f.stepId}-${f.message}`}
                    className="flex items-start gap-2 rounded-md border border-border bg-background p-2 text-sm"
                  >
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium',
                        TONE[f.severity],
                      )}
                    >
                      {SEVERITY[f.severity]}
                    </span>
                    <span className="grid gap-1">
                      <span className="text-text">{f.message}</span>
                      {f.stepId && n ? (
                        <Link
                          to="/tests/$testId"
                          params={{ testId: workflowId }}
                          search={{ kind: 'workflow', step: f.stepId }}
                          className="w-fit text-xs font-medium text-primary underline"
                        >
                          Go to step {n}
                        </Link>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <AiWarnings warnings={review.data.warnings} />
          <p className="text-xs text-muted-text">
            {provider && provider.model === review.data.model ? `${provider.label} · ` : ''}
            {review.data.model} · reviewed version {version}
            {review.data.cached ? ' · saved earlier' : ''}
          </p>
        </>
      ) : null}
    </section>
  );
}
