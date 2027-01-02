import {
  REWRITE_MAX_BYTES,
  type RewriteLength,
  RewriteResponse,
  type RewriteTone,
} from '@runvey/contracts';
import { useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { CopyButton } from '../parts.tsx';
import type { ToolProps } from '../registry.ts';

const TONES: [RewriteTone, string][] = [
  ['neutral', 'Neutral'],
  ['friendly', 'Friendly'],
  ['formal', 'Formal'],
  ['concise', 'Concise'],
];
const LENGTHS: [RewriteLength, string][] = [
  ['shorter', 'Shorter'],
  ['same', 'About the same'],
  ['longer', 'Longer'],
];

export const REWRITE_NOTE =
  "Your text is sent to this workspace's AI provider to rewrite it. Runvey doesn't keep it.";

const byteLength = (s: string) => new TextEncoder().encode(s).length;

export default function RewriteTool(_: ToolProps) {
  const status = useAiStatus();
  const [text, setText] = useState('');
  const [tone, setTone] = useState<RewriteTone>('neutral');
  const [length, setLength] = useState<RewriteLength>('same');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status.isPending) return <Skeleton className="h-40" />;
  if (status.data && !status.data.available) return <AiUnavailable status={status.data} />;

  const bytes = byteLength(text);
  const tooLong = bytes > REWRITE_MAX_BYTES;

  const rewrite = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api('POST', '/ai/tools/rewrite', {
        schema: RewriteResponse,
        body: { text, tone, targetLength: length },
      });
      setResult(r.text);
    } catch (err) {
      setError(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-text">{REWRITE_NOTE}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44">
          <FormField label="Tone">
            <NativeSelect value={tone} onChange={(e) => setTone(e.target.value as RewriteTone)}>
              {TONES.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <div className="w-44">
          <FormField label="Length">
            <NativeSelect
              value={length}
              onChange={(e) => setLength(e.target.value as RewriteLength)}
            >
              {LENGTHS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        {/* Busy, the button stays focusable (aria-disabled): disabling it would drop focus. */}
        <Button
          onClick={() => (busy ? undefined : void rewrite())}
          disabled={!text.trim() || tooLong}
          aria-disabled={busy || undefined}
        >
          {busy ? 'Rewriting…' : 'Rewrite'}
        </Button>
      </div>
      <FormAlert message={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          label="Text"
          hint={`${bytes.toLocaleString('en')} of ${REWRITE_MAX_BYTES.toLocaleString('en')} bytes`}
          error={tooLong ? 'The text is too long (at most 8 KB).' : undefined}
        >
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} />
        </FormField>
        <section aria-label="Rewritten" className="grid content-start gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Rewritten</h3>
            <CopyButton text={result ?? ''} />
          </div>
          {result === null ? (
            <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-text">
              The rewritten text appears here.
            </p>
          ) : (
            <p className="whitespace-pre-wrap rounded-md border border-border bg-surface p-3 text-sm">
              {result}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
