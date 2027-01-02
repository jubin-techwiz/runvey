import { type AiProvider, AiProviderTestResult } from '@runvey/contracts';
import { useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { SettingsCard } from '@/settings/SettingsPage.tsx';
import { Button } from '@/ui/button.tsx';
import { Label } from '@/ui/label.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';

const PROMPT = 'Reply with one short sentence saying you can hear me.';
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

// The minimal model test bench: one message to one provider, and what came back.
export function TestMessage({ providers }: { providers: AiProvider[] }) {
  const toId = useId();
  const messageId = useId();
  const [to, setTo] = useState(() => (providers.find((p) => p.isDefault) ?? providers[0])?.id);
  const [prompt, setPrompt] = useState(PROMPT);
  const [result, setResult] = useState<AiProviderTestResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = providers.find((p) => p.id === to) ?? providers[0];

  const send = async () => {
    if (!target) return;
    setBusy(true);
    setFailure(null);
    setResult(null);
    try {
      setResult(
        await api('POST', `/instance/ai/providers/${encodeURIComponent(target.id)}/test`, {
          body: { prompt },
          schema: AiProviderTestResult,
          workspaceId: null,
        }),
      );
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsCard title="Send a test message">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={toId}>To</Label>
          <NativeSelect
            id={toId}
            className="max-w-xs"
            value={target?.id}
            onChange={(e) => setTo(e.target.value)}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} · {p.model}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Label htmlFor={messageId} className="sr-only">
          Message
        </Label>
        <Textarea
          id={messageId}
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void send()} disabled={busy || prompt.trim() === ''}>
            {busy ? 'Sending…' : 'Send'}
          </Button>
          <span className="text-xs text-muted-text">
            Uses this provider's key and counts toward no workspace.
          </span>
        </div>
        <FormAlert message={failure} />
        <div role="status" className="grid gap-1 empty:hidden">
          {result ? (
            <>
              <p className="border-t border-border pt-3 text-sm whitespace-pre-wrap text-text">
                {result.reply}
              </p>
              <p className="text-xs text-muted-text">
                {result.inputTokens} tokens in · {result.outputTokens} out ·{' '}
                {seconds(result.durationMs)}
              </p>
            </>
          ) : null}
        </div>
      </div>
    </SettingsCard>
  );
}
