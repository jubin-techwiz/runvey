import type { ReviewAction, ReviewState } from './review-state.ts';

// Checks proposed from what the flow did: where the page ended up, and the API answers it got.
export function AssertionsStage({
  state,
  dispatch,
}: {
  state: ReviewState;
  dispatch: (a: ReviewAction) => void;
}) {
  const proposals = state.review.assertions;
  if (proposals.length === 0)
    return <p className="text-sm text-muted-text">No checks to propose for this recording.</p>;
  return (
    <ul aria-label="Proposed checks" className="grid max-w-2xl gap-2">
      {proposals.map((a) => (
        <li key={a.id} className="rounded-md border border-border p-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={state.assertions[a.id] ?? false}
              onChange={(e) =>
                dispatch({ type: 'assertion', id: a.id, kept: e.currentTarget.checked })
              }
            />
            <span className="grid">
              <span className="font-medium">{a.label}</span>
              <span className="text-xs text-muted-text">
                {a.insertAfterIndex < 0
                  ? 'At the end of the step'
                  : `After action ${a.insertAfterIndex + 1}`}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
