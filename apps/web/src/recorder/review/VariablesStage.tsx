import { FormField } from '@/components/FormField.tsx';
import { Input } from '@/ui/input.tsx';
import {
  isLockedSecret,
  type ReviewAction,
  type ReviewState,
  variableProblem,
} from './review-state.ts';

// Values typed during the recording, each proposed as a variable. A kept one replaces the typed
// value in every action that used it; a secret one is left for the environment to fill in.
export function VariablesStage({
  state,
  dispatch,
}: {
  state: ReviewState;
  dispatch: (a: ReviewAction) => void;
}) {
  const proposals = state.review.variables;
  if (proposals.length === 0)
    return (
      <p className="text-sm text-muted-text">
        Nothing typed in this recording looks like a variable.
      </p>
    );
  return (
    <ul aria-label="Proposed variables" className="grid max-w-2xl gap-2">
      {proposals.map((v) => {
        const choice = state.variables[v.id] ?? { kept: false, name: v.name };
        const locked = isLockedSecret(state, v.id);
        return (
          <li key={v.id} className="grid gap-2 rounded-md border border-border p-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={choice.kept}
                disabled={locked}
                onChange={(e) =>
                  dispatch({ type: 'variable', id: v.id, kept: e.currentTarget.checked })
                }
              />
              <span className="grid">
                <span className="font-medium">{v.label}</span>
                <span className="text-xs text-muted-text">
                  Used by {v.actionIndexes.length === 1 ? 'action' : 'actions'}{' '}
                  {v.actionIndexes.map((i) => i + 1).join(', ')}
                  {v.detected ? '' : ' · not detected, offered for every typed value'}
                </span>
              </span>
            </label>
            {choice.kept ? (
              <div className="grid gap-1 pl-6">
                <FormField
                  label={`Name for ${v.label}`}
                  error={variableProblem(choice.name) ?? undefined}
                >
                  <Input
                    className="max-w-xs font-mono"
                    value={choice.name}
                    onChange={(e) =>
                      dispatch({ type: 'variable', id: v.id, name: e.currentTarget.value })
                    }
                  />
                </FormField>
                {v.secret ? (
                  <p className="text-xs text-muted-text">Set it in the environment as a secret.</p>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
