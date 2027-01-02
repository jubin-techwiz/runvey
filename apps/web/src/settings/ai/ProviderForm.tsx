import {
  type AiModelInfo,
  AiModelList,
  type AiPreset,
  AiProvider,
  AiProviderTestResult,
  CreateAiProviderRequest,
  DEFAULT_ANTHROPIC_MODEL,
  OkResponse,
  PRESETS,
  UpdateAiProviderRequest,
} from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { ModelPicker } from './ModelPicker.tsx';

// The order the Add form offers them in: local first, then the hosted ones, then the escape hatch.
const PRESET_ORDER: AiPreset[] = [
  'ollama',
  'anthropic',
  'openai',
  'gemini',
  'openrouter',
  'omniroute',
  'custom',
];
const DOCKER_HINT = 'In Docker, use http://host.docker.internal:11434/v1';
const OLLAMA_CONTEXT =
  'Ollama cuts prompts longer than its context length. Set OLLAMA_CONTEXT_LENGTH to 16384 or more on the Ollama server for AI actions.';
const defaultModel = (p: AiPreset) => (p === 'anthropic' ? DEFAULT_ANTHROPIC_MODEL : '');

type Field = 'label' | 'baseUrl' | 'apiKey' | 'model';
type Errors = Partial<Record<Field, string>>;

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Errors {
  const out: Errors = {};
  for (const i of issues) {
    const f = i.path[0] as Field;
    if (!out[f]) out[f] = i.message;
  }
  return out;
}

// Add a provider (provider undefined) or edit one. The key is write-only: a saved key shows
// "Saved" and is replaced only when a new one is typed.
export function ProviderForm({
  provider,
  onDone,
}: {
  provider?: AiProvider | undefined;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const headingId = useId();
  const testHintId = useId();
  const editing = provider !== undefined;
  const [preset, setPreset] = useState<AiPreset>(provider?.preset ?? 'ollama');
  const [label, setLabel] = useState(provider?.label ?? PRESETS.ollama.label);
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? PRESETS.ollama.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(provider?.model ?? defaultModel('ollama'));
  const [models, setModels] = useState<AiModelInfo[] | null>(null);
  const [tested, setTested] = useState<AiProviderTestResult | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const keyRequired = PRESETS[preset].keyRequired;
  const title = editing ? `Edit ${provider.label}` : 'Add provider';

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['ai'] });

  const choosePreset = (next: AiPreset) => {
    // A name or model still at the old preset's default follows the new preset.
    if (label === PRESETS[preset].label) setLabel(PRESETS[next].label);
    if (model === defaultModel(preset)) setModel(defaultModel(next));
    setBaseUrl(PRESETS[next].baseUrl);
    setPreset(next);
    setErrors({});
    setModels(null);
    setTested(null);
  };

  const run = async (work: () => Promise<unknown>) => {
    setFailure(null);
    setBusy(true);
    try {
      await work();
      return true;
    } catch (err) {
      setFailure(formErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const key = apiKey.trim();
    const url = baseUrl.trim();
    if (editing) {
      const parsed = UpdateAiProviderRequest.safeParse({
        label,
        baseUrl: url,
        model,
        ...(key ? { apiKey: key } : {}),
      });
      if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
      setErrors({});
      const ok = await run(() =>
        api('PATCH', `/instance/ai/providers/${encodeURIComponent(provider.id)}`, {
          body: parsed.data,
          schema: AiProvider,
          workspaceId: null,
        }),
      );
      if (!ok) return;
      toast('Provider saved');
    } else {
      const parsed = CreateAiProviderRequest.safeParse({
        preset,
        label,
        model,
        ...(url ? { baseUrl: url } : {}),
        ...(key ? { apiKey: key } : {}),
      });
      if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
      setErrors({});
      const { enabled: _enabled, ...body } = parsed.data;
      const ok = await run(() =>
        api('POST', '/instance/ai/providers', { body, schema: AiProvider, workspaceId: null }),
      );
      if (!ok) return;
      toast('Provider added');
    }
    await refresh();
    onDone();
  };

  // The settings as typed, for listing models or a test message before saving. Editing lends
  // the saved key when no new one is typed.
  const probeBody = () => {
    const key = apiKey.trim();
    const url = baseUrl.trim();
    return {
      preset,
      ...(url ? { baseUrl: url } : {}),
      ...(key ? { apiKey: key } : {}),
      ...(editing ? { providerId: provider.id } : {}),
    };
  };

  const loadModels = () =>
    run(async () => {
      const list = await api('POST', '/instance/ai/probe/models', {
        body: probeBody(),
        schema: AiModelList,
        workspaceId: null,
      });
      setModels(list.models);
    });

  const testConnection = () => {
    if (!model.trim()) return setErrors((e) => ({ ...e, model: 'Pick a model.' }));
    setTested(null);
    return run(async () => {
      setTested(
        await api('POST', '/instance/ai/probe/message', {
          body: { ...probeBody(), model: model.trim() },
          schema: AiProviderTestResult,
          workspaceId: null,
        }),
      );
    });
  };

  const setEnabled = async (enabled: boolean) => {
    if (!provider) return;
    const ok = await run(() =>
      api('PATCH', `/instance/ai/providers/${encodeURIComponent(provider.id)}`, {
        body: { enabled },
        schema: AiProvider,
        workspaceId: null,
      }),
    );
    if (ok) {
      await refresh();
      toast(enabled ? 'Provider turned on' : 'Provider turned off');
    }
  };

  const remove = async () => {
    if (!provider) return;
    const ok = await run(() =>
      api('DELETE', `/instance/ai/providers/${encodeURIComponent(provider.id)}`, {
        schema: OkResponse,
        workspaceId: null,
      }),
    );
    if (ok) {
      await refresh();
      toast('Provider deleted');
      onDone();
    }
  };

  const keyHint = [
    editing && provider.hasKey ? 'Saved. Type a new key to replace it.' : null,
    keyRequired ? null : `Optional for ${PRESETS[preset].label}.`,
    "Stored encrypted. It's never shown again.",
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <form
      aria-labelledby={headingId}
      noValidate
      onSubmit={(e) => void onSubmit(e)}
      className="mt-4 grid gap-4 rounded-lg border border-border bg-background p-4"
    >
      <h3 id={headingId} className="text-sm font-semibold text-text">
        {title}
      </h3>
      <FormAlert message={failure} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Provider">
          <NativeSelect
            value={preset}
            disabled={editing}
            onChange={(e) => choosePreset(e.target.value as AiPreset)}
          >
            {PRESET_ORDER.map((p) => (
              <option key={p} value={p}>
                {PRESETS[p].label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Name" error={errors.label}>
          <Input autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
        </FormField>
        <FormField
          label="Base URL"
          hint={preset === 'ollama' ? DOCKER_HINT : undefined}
          error={errors.baseUrl}
        >
          <Input
            autoComplete="off"
            inputMode="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </FormField>
        <FormField label="API key" hint={keyHint} error={errors.apiKey}>
          <Input
            type="password"
            autoComplete="new-password"
            placeholder={editing && provider.hasKey ? 'Saved' : keyRequired ? '' : 'Not needed'}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </FormField>
        <div className="grid gap-3 sm:col-span-2">
          {preset === 'ollama' ? <p className="text-xs text-muted-text">{OLLAMA_CONTEXT}</p> : null}
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <FormField label="Model" error={errors.model}>
                <Input
                  autoComplete="off"
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setTested(null);
                  }}
                />
              </FormField>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void loadModels()}
            >
              Load models
            </Button>
          </div>
          {models ? (
            <ModelPicker
              models={models}
              providerLabel={PRESETS[preset].label}
              value={model}
              onPick={(id) => {
                setModel(id);
                setTested(null);
                setErrors(({ model: _model, ...rest }) => rest);
              }}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              aria-describedby={testHintId}
              onClick={() => void testConnection()}
            >
              Test connection
            </Button>
            <span id={testHintId} className="text-xs text-muted-text">
              Sends one short message. A paid provider bills the few tokens it uses.
            </span>
          </div>
          {tested ? (
            <p role="status" className="text-sm text-text">
              Connected. {model.trim()} answered in {(tested.durationMs / 1000).toFixed(1)} s ·{' '}
              {tested.inputTokens} tokens in · {tested.outputTokens} out.
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {editing ? 'Save changes' : 'Save provider'}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {editing ? (
          <>
            <div className="flex-1" />
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void setEnabled(!provider.enabled)}
            >
              {provider.enabled ? 'Turn off' : 'Turn on'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </Button>
          </>
        ) : null}
      </div>
      {editing ? (
        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete {provider.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its saved key is deleted too. If it's the default, AI stops in every workspace until
              another provider is made the default.
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => void remove()}>Delete provider</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </form>
  );
}
