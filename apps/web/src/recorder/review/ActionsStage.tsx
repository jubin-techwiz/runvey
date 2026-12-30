import { BrowserStepEditor } from '@/workflows/browser/BrowserStepEditor.tsx';
import { bakedDraft, type ReviewAction, type ReviewState } from './review-state.ts';

// The captured actions in the browser step editor, with kept variables in place.
export function ActionsStage({
  state,
  dispatch,
}: {
  state: ReviewState;
  dispatch: (a: ReviewAction) => void;
}) {
  return (
    <section aria-label="Actions" className="grid max-w-3xl gap-2">
      <BrowserStepEditor
        value={bakedDraft(state)}
        onChange={(draft) => dispatch({ type: 'draft', draft })}
        lastValues={undefined}
        readOnly={false}
      />
    </section>
  );
}
