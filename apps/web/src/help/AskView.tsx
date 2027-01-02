import type { AiStatus } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { Composer } from '@/ai/Composer.tsx';
import { MessageList } from '@/ai/MessageList.tsx';
import { SafeMarkdown } from '@/ai/SafeMarkdown.tsx';
import { type AskItem, useAiPanel } from '@/app-shell/ai-panel-state.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { TYPE_LABELS } from './api.ts';
import { useHelp } from './help-state.tsx';
import { useAsk } from './use-ask.ts';

export const ASK_FOOTER = "Answers come only from Runvey's help articles. Nothing is saved.";

type Row = { id: string; role: 'user' | 'assistant'; content: string; item: AskItem };

// Links to help articles close the panel: it is modal, so the article would stay hidden under it.
// The conversation is kept, so reopening the panel shows it again.
function useClosePanel(): () => void {
  const { setOpen } = useAiPanel();
  return () => setOpen(false);
}

function Citation({ c }: { c: AskItem['citations'][number] }) {
  const close = useClosePanel();
  return (
    <Link
      to={`/help/${c.articleId}` as never}
      {...(c.anchor ? { hash: c.anchor } : {})}
      onClick={close}
      aria-label={`Source ${c.n}: ${c.title}`}
      className="text-primary no-underline"
    >
      [{c.n}]
    </Link>
  );
}

function Answer({ item }: { item: AskItem }) {
  const sourcesId = useId();
  const close = useClosePanel();
  const byN = new Map(item.citations.map((c) => [c.n, c]));
  return (
    <div className="grid gap-2">
      <span className="text-xs font-semibold text-primary">✦ From the help articles</span>
      {item.notCovered ? (
        <div className="grid gap-2 text-sm">
          <p className="font-medium">The help articles don't cover this yet.</p>
          {item.closest.length ? (
            <>
              <p className="text-muted-text">These are the closest articles:</p>
              {item.closest.map((a) => (
                <Link
                  key={a.id}
                  to="/help/$articleId"
                  params={{ articleId: a.id }}
                  onClick={close}
                  className="grid gap-0.5 rounded-md border px-3 py-2 hover:bg-surface-hover"
                >
                  <span className="font-medium text-primary">{a.title}</span>
                  <span className="text-xs text-muted-text">
                    {TYPE_LABELS[a.type as keyof typeof TYPE_LABELS] ?? a.type}
                  </span>
                </Link>
              ))}
            </>
          ) : null}
        </div>
      ) : item.answer ? (
        <SafeMarkdown
          text={item.answer}
          cite={(n) => {
            const c = byN.get(n);
            return c ? <Citation c={c} /> : null;
          }}
        />
      ) : null}
      {item.state === 'streaming' ? (
        <p className="text-sm text-muted-text">Writing an answer…</p>
      ) : null}
      {item.state === 'stopped' ? <p className="text-xs text-muted-text">Stopped.</p> : null}
      {item.state === 'error' ? (
        <p
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text"
        >
          {item.error}
        </p>
      ) : null}
      {item.citations.length ? (
        <section aria-labelledby={sourcesId} className="grid gap-1 border-t pt-2 text-sm">
          <h3 id={sourcesId} className="text-xs font-semibold text-muted-text">
            Sources
          </h3>
          {item.citations.map((c) => (
            <Link
              key={c.n}
              to={`/help/${c.articleId}` as never}
              {...(c.anchor ? { hash: c.anchor } : {})}
              onClick={close}
              className="flex gap-2 rounded-md px-1 py-0.5 hover:bg-surface-hover"
            >
              <span className="text-muted-text">[{c.n}]</span>
              <span className="text-primary">{c.title}</span>
            </Link>
          ))}
        </section>
      ) : null}
    </div>
  );
}

// When AI can't run: why, and the help articles can still be searched.
function Unavailable({ status }: { status: AiStatus }) {
  const help = useHelp();
  const [q, setQ] = useState('');
  const searchId = useId();
  return (
    <div className="grid gap-3 p-4">
      <AiUnavailable status={status} />
      <p className="text-sm font-medium">You can still search the help articles</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          help.setQuery(q);
          help.setOpen(true);
        }}
      >
        <label htmlFor={searchId} className="sr-only">
          Search help
        </label>
        <Input
          id={searchId}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search help articles"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
    </div>
  );
}

// Help mode: Ask AI, answered only from the help articles, with the sources it used.
export function AskView({ status }: { status: AiStatus }) {
  const { items, ask, stop, streaming } = useAsk();
  const { takeQuestion, pendingQuestion } = useAiPanel();
  const [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  // A question handed over from the Help sheet or an article is asked once, when it arrives.
  useEffect(() => {
    if (!status.available || pendingQuestion === null) return;
    const q = takeQuestion();
    if (q) void ask(q);
  }, [status.available, pendingQuestion, takeQuestion, ask]);
  if (!status.available) return <Unavailable status={status} />;
  const rows: Row[] = items.flatMap((item) => [
    { id: `${item.id}-q`, role: 'user' as const, content: item.question, item },
    { id: item.id, role: 'assistant' as const, content: item.answer, item },
  ]);
  const submit = () => {
    const q = text.trim();
    if (!q || streaming) return;
    setText('');
    void ask(q).then(() => input.current?.focus());
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MessageList
        items={rows}
        label="Questions and answers"
        empty={
          <p className="text-sm text-muted-text">
            Ask how to do something in Runvey. The answer comes from the help articles, with links
            to them.
          </p>
        }
        renderAssistant={(row) => <Answer item={row.item} />}
      />
      <div aria-live="polite" className="sr-only">
        {items.at(-1)?.state === 'done'
          ? items.at(-1)?.notCovered
            ? 'Not covered by the help articles. The closest articles are listed.'
            : items.at(-1)?.answer
          : ''}
      </div>
      <Composer
        inputRef={input}
        value={text}
        onChange={setText}
        onSubmit={submit}
        disabled={text.trim() === ''}
        streaming={streaming}
        onStop={stop}
        label="Ask about Runvey"
        placeholder="How do I…?"
        hint={ASK_FOOTER}
        submitLabel="Ask"
      />
    </div>
  );
}
