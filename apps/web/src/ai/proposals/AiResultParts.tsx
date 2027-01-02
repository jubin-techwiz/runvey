import type { AiActionResponse } from '@runvey/contracts';
import { Sparkles } from 'lucide-react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import type { AiActionError } from '@/ai/use-ai-action.ts';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { Button } from '@/ui/button.tsx';

// Pieces every AI result shares: the "✦ AI" tag, Thinking… with Stop, the error with Ask again,
// and the footer naming the model and tokens.

export function AiTag() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-primary px-2 py-0.5 text-xs font-semibold text-primary">
      ✦ AI
    </span>
  );
}

export function AiThinking({ onStop }: { onStop: () => void }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-muted-text"
    >
      <Sparkles aria-hidden="true" className="size-4 animate-pulse text-primary" />
      <span className="flex-1">Thinking…</span>
      <Button size="sm" variant="outline" onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}

const UNAVAILABLE = {
  ai_not_configured: 'not_configured',
  ai_disabled: 'disabled',
  ai_quota: 'quota',
} as const;

export function AiError({ error, onRetry }: { error: AiActionError; onRetry: () => void }) {
  const reason = UNAVAILABLE[error.code as keyof typeof UNAVAILABLE];
  if (reason) return <AiUnavailable status={{ reason }} />;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text"
    >
      <span className="flex-1">{error.message}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Ask again
      </Button>
    </div>
  );
}

const n = (v: number) => v.toLocaleString();

export function AiFooter({ data }: { data: Omit<AiActionResponse, 'proposal'> }) {
  const provider = useAiStatus().data?.provider;
  const who = provider && provider.model === data.model ? `${provider.label} · ` : '';
  return (
    <p className="text-xs text-muted-text">
      {who}
      {data.model} · {n(data.usage.inputTokens)} tokens in · {n(data.usage.outputTokens)} out
      {data.cached ? ' · saved with this run' : ''}
    </p>
  );
}

// The server's notes about what it dropped (a suggestion for a step that isn't there).
export function AiWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <ul className="grid gap-1 text-xs text-warning">
      {warnings.map((w) => (
        <li key={w}>{w}</li>
      ))}
    </ul>
  );
}
