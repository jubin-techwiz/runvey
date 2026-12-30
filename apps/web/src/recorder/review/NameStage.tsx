import { FormField } from '@/components/FormField.tsx';
import { Input } from '@/ui/input.tsx';
import type { ReviewAction, ReviewState } from './review-state.ts';

// What the recording is saved as: a workflow with one browser step, so API steps can follow it.
export function NameStage({
  state,
  dispatch,
  environmentName,
}: {
  state: ReviewState;
  dispatch: (a: ReviewAction) => void;
  environmentName: string | null;
}) {
  return (
    <div className="grid max-w-xl gap-4">
      <FormField
        label="Workflow name"
        error={state.workflowName.trim() ? undefined : 'Enter a name for the workflow.'}
      >
        <Input
          value={state.workflowName}
          onChange={(e) => dispatch({ type: 'name', workflowName: e.currentTarget.value })}
        />
      </FormField>
      <FormField label="Step name">
        <Input
          value={state.stepName}
          onChange={(e) => dispatch({ type: 'name', stepName: e.currentTarget.value })}
        />
      </FormField>
      <p className="text-sm text-muted-text">
        Saved as a workflow with one browser step, so you can add API steps after it.
        {environmentName ? ` It runs on ${environmentName} unless a run picks another.` : ''}
      </p>
    </div>
  );
}
