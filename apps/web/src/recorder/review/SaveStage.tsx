import { Environment, type Environment as EnvironmentT } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Network, Play, Save, TriangleAlert } from 'lucide-react';
import { type Dispatch, useId, useState } from 'react';
import { ImproveSuggestions } from '@/ai/proposals/ImproveSuggestions.tsx';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { CheckboxField, FormAlert, FormField } from '@/components/FormField.tsx';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import {
  buildWorkflow,
  definesVariable,
  hostCovered,
  type RecordedUrl,
  type ReviewAction,
  type ReviewState,
  recordedSecrets,
  recordedUrls,
  startWebApp,
  suggestWebAppName,
  webAppNameProblem,
} from './review-state.ts';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const originOf = (url: string) => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
};

// What will be saved, where it runs, and what happens to the passwords typed while recording;
// then Save or Save & run.
export function SaveStage({
  state,
  dispatch,
  environments,
  startUrl,
  recordingId,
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
  recordingId: string;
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
  const app = startWebApp(startUrl, env);
  // The environment whose web app offer was declined, so its full URLs are kept.
  const [declined, setDeclined] = useState<string | null>(null);
  const [added, setAdded] = useState<{ envId: string; name: string } | null>(null);
  const origin = originOf(startUrl);
  const offering = env !== null && app === null && origin !== null && declined !== env.id;
  const urls = recordedUrls(state, app);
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
      {env && offering && origin ? (
        <WebAppOffer
          env={env}
          origin={origin}
          startUrl={startUrl}
          workspaceId={workspaceId}
          onDecline={() => setDeclined(env.id)}
          onAdded={(name) => setAdded({ envId: env.id, name })}
        />
      ) : null}
      {env && app && added?.envId === env.id ? (
        <p role="status" className="flex gap-2 text-sm">
          <Check aria-hidden="true" className="size-4 shrink-0 text-success" />
          {`${added.name} is one of ${env.name}'s web apps now.`}
        </p>
      ) : null}
      {!env ? (
        <p className="text-sm text-muted-text">
          With no environment, URLs are saved as recorded. Pick one to save them by web app name.
        </p>
      ) : null}
      {urls.length ? <SavedUrls urls={urls} /> : null}
      {secrets ? (
        <Passwords
          state={state}
          dispatch={dispatch}
          env={env}
          startUrl={startUrl}
          workspaceId={workspaceId}
          offering={offering}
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
      </div>
      <ImproveSuggestions state={state} dispatch={dispatch} recordingId={recordingId} />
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

// No web app of the environment holds the start URL: offer to add its address as one, so the
// workflow saves {{name}}/… and runs on every environment that has the web app. Its address is
// trusted there too, so this takes the place of the trusted-host offer.
function WebAppOffer({
  env,
  origin,
  startUrl,
  workspaceId,
  onDecline,
  onAdded,
}: {
  env: EnvironmentT;
  origin: string;
  startUrl: string;
  workspaceId: string | null;
  onDecline: () => void;
  onAdded: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(() => suggestWebAppName(startUrl));
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const trimmed = name.trim();
  const problem = trimmed ? webAppNameProblem(trimmed, env) : 'Enter a name for the web app.';

  const add = async () => {
    if (problem) return;
    setAdding(true);
    setFailure(null);
    try {
      await api('PATCH', `/environments/${encodeURIComponent(env.id)}`, {
        schema: Environment,
        body: {
          webApps: [
            ...env.webApps.map((w) => ({ name: w.name, url: w.url })),
            { name: trimmed, url: origin },
          ],
          expectedUpdatedAt: env.updatedAt,
        },
        workspaceId,
      });
      onAdded(trimmed);
      await queryClient.invalidateQueries({ queryKey: ['environments', workspaceId] });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <fieldset className="grid gap-3 rounded-lg border border-primary/60 p-4">
      <legend className="px-1 text-sm font-medium">
        {`Save ${origin} as web app ${trimmed || '…'} in ${env.name}`}
      </legend>
      <p className="text-sm text-muted-text">
        {`Then this workflow saves {{${trimmed || 'name'}}}/… instead of the full address and runs on every environment that has that web app. Its address also counts as one of ${env.name}'s hosts, so ${env.name}'s passwords can be typed there.`}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <FormField label="Web app name" error={problem ?? undefined}>
          <Input
            className="w-48 font-mono"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </FormField>
        <Button disabled={adding || problem !== null} onClick={() => void add()}>
          Save as web app
        </Button>
        <Button variant="outline" disabled={adding} onClick={onDecline}>
          Keep full URLs
        </Button>
      </div>
      <FormAlert message={failure} />
    </fieldset>
  );
}

// Each full address the workflow holds and how it's saved.
function SavedUrls({ urls }: { urls: RecordedUrl[] }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label="How URLs are saved" className="w-full min-w-[32rem] text-left text-sm">
        <thead className="text-xs text-muted-text">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Where
            </th>
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Recorded
            </th>
            <th scope="col" className="py-1.5 font-medium">
              Saved as
            </th>
          </tr>
        </thead>
        <tbody>
          {urls.map((u) => (
            <tr key={u.key} className="border-t border-border align-top">
              <th scope="row" className="py-1.5 pr-3 font-normal">
                {u.where}
              </th>
              <td className="break-all py-1.5 pr-3 font-mono text-xs">{u.recorded}</td>
              <td
                className={cn(
                  'break-all py-1.5 font-mono text-xs',
                  u.saved ? 'text-success' : 'text-muted-text',
                )}
              >
                {u.saved ?? 'As recorded'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
  offering,
}: {
  state: ReviewState;
  dispatch: Dispatch<ReviewAction>;
  env: EnvironmentT | null;
  startUrl: string;
  workspaceId: string | null;
  // The web app offer is shown; it covers the host, so the trusted-host offer waits.
  offering: boolean;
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
          ) : !offering && !hostCovered(startUrl, env) ? (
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
