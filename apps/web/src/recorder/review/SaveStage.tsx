import { Environment, type Environment as EnvironmentT } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Network, Play, Save, Sparkles, TriangleAlert } from 'lucide-react';
import { type Dispatch, useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { CheckboxField, FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import {
  buildWorkflow,
  definesVariable,
  hostCovered,
  type ReviewAction,
  type ReviewState,
  recordedSecrets,
} from './review-state.ts';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

// What will be saved, where it runs, and what happens to the passwords typed while recording;
// then Save or Save & run.
export function SaveStage({
  state,
  dispatch,
  environments,
  startUrl,
  workspaceId,
  busy,
  onSave,
  onSaveAndRun,
  onApiWorkflow,
}: {
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  environments: EnvironmentT[];
  startUrl: string;
  workspaceId: string | null;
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
  const env = environments.find((e) => e.id === state.environmentId) ?? null;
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
      <FormField
        label="Environment"
        hint={
          env
            ? `The workflow runs on ${env.name} unless a run picks another.`
            : 'The workflow runs on the environment selected in the header.'
        }
      >
        <NativeSelect
          value={state.environmentId ?? ''}
          onChange={(e) =>
            dispatch({ type: 'environment', environmentId: e.currentTarget.value || null })
          }
        >
          {environments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.protected ? `${e.name} (production)` : e.name}
            </option>
          ))}
          <option value="">None (use the one selected in the header)</option>
        </NativeSelect>
      </FormField>
      {secrets ? (
        <Passwords
          state={state}
          dispatch={dispatch}
          env={env}
          startUrl={startUrl}
          workspaceId={workspaceId}
        />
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
      <p className="text-xs text-muted-text">
        After saving, the recording and its typed values are deleted. The workflow keeps everything
        it needs.
      </p>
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

// Secrets aren't saved in the workflow. Each recorded password can go to the environment as a
// secret, and the environment must trust the recorded site, or the password isn't typed there.
function Passwords({
  state,
  dispatch,
  env,
  startUrl,
  workspaceId,
}: {
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  env: EnvironmentT | null;
  startUrl: string;
  workspaceId: string | null;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const host = hostOf(startUrl);
  const names = recordedSecrets(state);

  const trust = async (target: EnvironmentT) => {
    setAdding(true);
    setFailure(null);
    try {
      await api('PATCH', `/environments/${encodeURIComponent(target.id)}`, {
        schema: Environment,
        body: { trustedHosts: [...target.trustedHosts, host], expectedUpdatedAt: target.updatedAt },
        workspaceId,
      });
      setAdded(`${target.id}:${host}`);
      await queryClient.invalidateQueries({ queryKey: ['environments', workspaceId] });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <fieldset className="grid gap-3 rounded-lg border border-border p-4">
      <legend className="px-1 text-sm font-medium">Passwords typed while recording</legend>
      {!env ? (
        <p className="flex gap-2 text-sm">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span>
            Pick an environment to keep the password in. You can still save; the run will stop at
            the password field until it has a value.
          </span>
        </p>
      ) : (
        <>
          {names.map((name, i) =>
            definesVariable(env, name) ? (
              <p key={name} className="flex gap-2 text-sm">
                <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
                <span>{`${env.name} already has a secret named {{${name}}}, so it's left as it is.`}</span>
              </p>
            ) : (
              <CheckboxField
                key={name}
                id={`${id}-${i}`}
                label={`Save the recorded {{${name}}} to ${env.name}`}
                note={`${env.name} has no secret with that name yet. It's stored encrypted, and you can change it in the environment later.`}
                checked={state.secretChoices[name] ?? true}
                onChange={(e) => dispatch({ type: 'secret', name, save: e.currentTarget.checked })}
              />
            ),
          )}
          {added === `${env.id}:${host}` ? (
            <p role="status" className="flex gap-2 text-sm">
              <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
              {`${host} is one of ${env.name}'s trusted hosts now.`}
            </p>
          ) : !hostCovered(startUrl, env) ? (
            <div
              role="note"
              className="grid gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm"
            >
              <p className="flex gap-2">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
                {`${host} isn't one of ${env.name}'s hosts, so its secrets won't be typed there.`}
              </p>
              <p className="text-xs text-muted-text">
                {env.baseUrl
                  ? `${env.name}'s base URL is ${env.baseUrl}.`
                  : `${env.name} has no base URL.`}
              </p>
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={adding}
                  onClick={() => void trust(env)}
                >
                  {`Add ${host} to ${env.name}'s trusted hosts`}
                </Button>
              </div>
            </div>
          ) : null}
          <FormAlert message={failure} />
        </>
      )}
    </fieldset>
  );
}
