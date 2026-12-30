import { Network, Play, Save, Sparkles } from 'lucide-react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { Button } from '@/ui/button.tsx';
import { buildWorkflow, type ReviewState } from './review-state.ts';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// What will be saved, then Save or Save & run.
export function SaveStage({
  state,
  busy,
  onSave,
  onSaveAndRun,
  onApiWorkflow,
}: {
  state: ReviewState;
  busy: boolean;
  onSave: () => void;
  onSaveAndRun: () => void;
  onApiWorkflow: (() => void) | undefined;
}) {
  const workflow = buildWorkflow(state, null);
  const step = workflow.steps[0];
  const actions = step?.type === 'browser' ? step.browser.actions.length : 0;
  const extracts = step?.type === 'browser' ? step.browser.extracts.length : 0;
  const secrets = state.review.variables.filter(
    (v) => v.secret && state.variables[v.id]?.kept,
  ).length;
  const checks = state.review.assertions.filter((a) => state.assertions[a.id]).length;
  return (
    <div className="grid max-w-2xl gap-4">
      <p className="text-sm">
        {[
          workflow.name,
          '1 browser step',
          n(actions, 'action'),
          `${n(workflow.variables.length, 'variable')}${secrets ? `, ${n(secrets, 'secret')}` : ''}`,
          n(extracts, 'extract'),
          n(checks, 'check'),
        ].join(' · ')}
      </p>
      {secrets ? (
        <p className="text-sm text-muted-text">
          Secrets are not saved in the workflow: give each one a value as a secret variable in the
          environment it runs on.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={onSave}>
          <Save aria-hidden="true" />
          Save
        </Button>
        <Button disabled={busy} onClick={onSaveAndRun}>
          <Play aria-hidden="true" />
          Save & run
        </Button>
        <ComingSoonAction label="Improve with AI" icon={Sparkles} />
      </div>
      {onApiWorkflow && state.review.apiCalls > 0 ? (
        <div className="grid gap-1 border-t border-border pt-3">
          <Button variant="ghost" className="justify-self-start" onClick={onApiWorkflow}>
            <Network aria-hidden="true" />
            API workflow from this flow
          </Button>
          <p className="text-xs text-muted-text">
            The recording saw {n(state.review.apiCalls, 'API call')}. Make a workflow that calls
            them directly, without the browser.
          </p>
        </div>
      ) : null}
    </div>
  );
}
