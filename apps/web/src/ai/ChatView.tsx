import { type AiMessage, type AiSubject, ErrorEnvelope, WORKSPACE_HEADER } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { Button } from '@/ui/button.tsx';
import { Label } from '@/ui/label.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { readSse } from './read-sse.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';

type ChatError = { code: string; message: string };
type Item = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  partial?: boolean;
  stopped?: boolean;
  error?: ChatError;
  usage?: { inputTokens: number; outputTokens: number };
};

// These say why AI can't run at all; the panel shows its "why" block for them instead.
const UNAVAILABLE = new Set(['ai_not_configured', 'ai_disabled', 'ai_quota']);
const LOST: ChatError = {
  code: 'NETWORK',
  message: 'The connection to Runvey was lost before the reply finished.',
};
const n = (v: number) => v.toLocaleString();
let seq = 0;
const localId = () => `local-${++seq}`;

// One conversation: messages, the box to ask in, and Stop while a reply streams.
export function ChatView({
  subject,
  provider,
  initial,
}: {
  // The page's object, or null when the person turned it off.
  subject: AiSubject | null;
  provider: { label: string; model: string } | undefined;
  initial?: { conversationId: string; messages: AiMessage[] } | undefined;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const inputId = useId();
  const hintId = useId();
  const [items, setItems] = useState<Item[]>(
    () =>
      initial?.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        partial: m.partial,
      })) ?? [],
  );
  const [text, setText] = useState('');
  const [streaming, setStreaming] = useState(false);
  // The finished reply, for screen readers: announced once, not per token.
  const [announce, setAnnounce] = useState('');
  const conversationId = useRef<string | undefined>(initial?.conversationId);
  const controller = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => controller.current?.abort(), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the newest text as it streams.
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [items]);

  const patch = (id: string, change: (i: Item) => Item) =>
    setItems((all) => all.map((i) => (i.id === id ? change(i) : i)));

  const send = async (message: string) => {
    const replyId = localId();
    setItems((all) => [
      ...all,
      { id: localId(), role: 'user', content: message },
      { id: replyId, role: 'assistant', content: '' },
    ]);
    setStreaming(true);
    setAnnounce('');
    const c = new AbortController();
    controller.current = c;
    const fail = (error: ChatError) => {
      patch(replyId, (i) => ({ ...i, partial: i.content !== '', error }));
      setAnnounce(error.message);
      if (UNAVAILABLE.has(error.code))
        void queryClient.invalidateQueries({ queryKey: ['ai', 'status', workspaceId] });
    };
    try {
      const headers: Record<string, string> = {
        accept: 'text/event-stream',
        'content-type': 'application/json',
      };
      if (workspaceId) headers[WORKSPACE_HEADER] = workspaceId;
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        signal: c.signal,
        body: JSON.stringify({
          ...(conversationId.current ? { conversationId: conversationId.current } : {}),
          // null tells the server to leave out the page, even one the conversation started on.
          subject: subject ? { kind: subject.kind, id: subject.id } : null,
          message,
        }),
      });
      if (!res.ok) {
        const env = ErrorEnvelope.safeParse(await res.json().catch(() => null));
        fail(
          env.success
            ? { code: env.data.error.code, message: env.data.error.message }
            : { code: 'HTTP_ERROR', message: `Runvey answered ${res.status}.` },
        );
        return;
      }
      let content = '';
      let finished = false;
      for await (const e of readSse(res)) {
        const data = e.data as Record<string, unknown>;
        if (e.event === 'delta' && typeof data.text === 'string') {
          content += data.text;
          const now = content;
          patch(replyId, (i) => ({ ...i, content: now }));
        } else if (e.event === 'done') {
          finished = true;
          if (typeof data.conversationId === 'string') conversationId.current = data.conversationId;
          const usage = data.usage as Item['usage'];
          patch(replyId, (i) => ({ ...i, ...(usage ? { usage } : {}) }));
          setAnnounce(content);
        } else if (e.event === 'error') {
          finished = true;
          fail({ code: String(data.code ?? 'ai_provider_error'), message: String(data.message) });
        }
      }
      if (!finished) fail(LOST);
      void queryClient.invalidateQueries({ queryKey: ['ai', 'conversations', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['ai', 'usage', workspaceId] });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError')
        patch(replyId, (i) => ({ ...i, partial: true, stopped: true }));
      else fail(LOST);
    } finally {
      if (controller.current === c) controller.current = null;
      setStreaming(false);
      input.current?.focus();
    }
  };

  const submit = () => {
    const message = text.trim();
    if (!message || streaming) return;
    setText('');
    void send(message);
  };

  const retry = (replyId: string) => {
    const at = items.findIndex((i) => i.id === replyId);
    const question = items[at - 1];
    if (question?.role !== 'user') return;
    setItems((all) => all.filter((i) => i.id !== replyId && i.id !== question.id));
    void send(question.content);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-text">
            {subject
              ? 'Ask about what this page shows. The AI sees it with secrets removed.'
              : 'Ask about testing in Runvey.'}
          </p>
        ) : (
          <ol className="grid gap-4" aria-label="Conversation">
            {items.map((item) => (
              <li key={item.id}>
                {item.role === 'user' ? (
                  <p className="ml-8 rounded-lg bg-surface-hover px-3 py-2 text-sm whitespace-pre-wrap text-text">
                    {item.content}
                  </p>
                ) : (
                  <div className="grid gap-2">
                    <span className="text-xs font-semibold text-primary">✦ AI</span>
                    {item.content ? <SafeMarkdown text={item.content} /> : null}
                    {!item.content && streaming && !item.error ? (
                      <p className="text-sm text-muted-text">Thinking…</p>
                    ) : null}
                    {item.stopped ? <p className="text-xs text-muted-text">Stopped.</p> : null}
                    {item.partial && !item.stopped && !item.error ? (
                      <p className="text-xs text-muted-text">This reply was cut off.</p>
                    ) : null}
                    {item.error ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text"
                      >
                        <span className="flex-1">{item.error.message}</span>
                        {UNAVAILABLE.has(item.error.code) ? null : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={streaming}
                            onClick={() => retry(item.id)}
                          >
                            Try again
                          </Button>
                        )}
                      </div>
                    ) : null}
                    {item.usage && provider ? (
                      <p className="text-xs text-muted-text">
                        {provider.label} · {provider.model} · {n(item.usage.inputTokens)} tokens in
                        · {n(item.usage.outputTokens)} out
                      </p>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        <div ref={bottom} />
      </div>
      <div data-testid="ai-live" aria-live="polite" className="sr-only">
        {announce}
      </div>
      <form
        className="grid gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Label htmlFor={inputId} className="sr-only">
          Ask the AI
        </Label>
        <Textarea
          ref={input}
          id={inputId}
          rows={3}
          value={text}
          readOnly={streaming}
          aria-describedby={hintId}
          placeholder={subject ? 'Ask about this page…' : 'Ask the AI…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-center gap-2">
          <span id={hintId} className="flex-1 text-xs text-muted-text">
            Enter to send · Shift+Enter for a new line · ⌘J closes
          </span>
          {streaming ? (
            <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>
              Stop
            </Button>
          ) : (
            <Button type="submit" disabled={text.trim() === ''}>
              Send
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
