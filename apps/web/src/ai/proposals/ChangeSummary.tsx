import type { AiChange, RunStep } from '@runvey/contracts';
import { describeAssertion } from './SuggestAssertions.tsx';

const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;

// What applying a change would do, in words: where, what it was (from the run), what it becomes.
function describe(change: AiChange, logged: RunStep | undefined) {
  if (change.kind === 'assertion') {
    const at = change.replaceIndex;
    const was = at === undefined ? undefined : logged?.assertions[at];
    return {
      where: at === undefined ? 'New check' : `Check ${at + 1}`,
      before: was ? [was.name, was.expected].filter(Boolean).join(' ') : null,
      after: describeAssertion(change.assertion),
    };
  }
  if (change.kind === 'selector') {
    return {
      where: `Action ${change.actionIndex + 1}`,
      before: logged?.browser?.actions[change.actionIndex]?.selector ?? null,
      after: change.selector,
    };
  }
  return {
    where:
      change.actionIndex === undefined
        ? 'Step timeout'
        : `Action ${change.actionIndex + 1} timeout`,
    before: null,
    after: seconds(change.timeoutMs),
  };
}

export function ChangeSummary({
  change,
  logged,
  testId,
}: {
  change: AiChange;
  logged: RunStep | undefined;
  testId?: string;
}) {
  const { where, before, after } = describe(change, logged);
  return (
    <p data-testid={testId} className="text-xs text-muted-text">
      {where}:{' '}
      {before ? (
        <>
          <span className="font-mono line-through">{before}</span>{' '}
          <span aria-hidden="true">→ </span>
          <span className="sr-only">becomes </span>
        </>
      ) : null}
      <span className="font-mono text-text">{after}</span>
    </p>
  );
}
