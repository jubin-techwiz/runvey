import type { ReviewAction, ReviewState } from './review-state.ts';

// Values the flow received (tokens, cookies, ids in API paths), proposed for later steps.
export function ExtractsStage({
  state,
  dispatch,
}: {
  state: ReviewState;
  dispatch: (a: ReviewAction) => void;
}) {
  const proposals = state.review.extracts;
  if (proposals.length === 0)
    return (
      <p className="text-sm text-muted-text">
        Nothing in the responses looks worth keeping for later steps.
      </p>
    );
  return (
    <ul aria-label="Proposed extracts" className="grid max-w-2xl gap-2">
      {proposals.map((e) => (
        <li key={e.id} className="rounded-md border border-border p-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={state.extracts[e.id] ?? false}
              onChange={(ev) =>
                dispatch({ type: 'extract', id: e.id, kept: ev.currentTarget.checked })
              }
            />
            <span className="grid">
              <span className="font-medium">{e.label}</span>
              <span className="font-mono text-xs text-muted-text">
                Saved as {`{{${e.extract.variable}}}`}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
