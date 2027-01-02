import type { AiConversationDetail, AiFeature } from '@runvey/contracts';
import { History, Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { AiUnavailable } from '@/ai/AiUnavailable.tsx';
import { ChatView } from '@/ai/ChatView.tsx';
import { ConversationList } from '@/ai/ConversationList.tsx';
import { ACTION_LABELS, actionsFor } from '@/ai/page-context.ts';
import { GenerateTests } from '@/ai/proposals/GenerateTests.tsx';
import { ReviewFindings } from '@/ai/proposals/ReviewFindings.tsx';
import { useAiStatus } from '@/ai/use-ai-status.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { AskView } from '@/help/AskView.tsx';
import { useHotkey } from '@/lib/hotkeys.ts';
import { useRestoreFocus } from '@/lib/restore-focus.ts';
import { Button } from '@/ui/button.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { useAiPanel } from './ai-panel-state.tsx';

export function AiPanel() {
  const { open, setOpen, toggle } = useAiPanel();
  // Allowed in inputs on purpose: the panel holds a chat box, and the same shortcut closes it.
  useHotkey('mod+j', toggle, { allowInInputs: true });
  const restoreFocus = useRestoreFocus(open);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 bg-surface-raised p-0 sm:max-w-md"
        data-testid="ai-panel"
        onCloseAutoFocus={restoreFocus}
      >
        <PanelBody />
      </SheetContent>
    </Sheet>
  );
}

function PanelBody() {
  const { subject, requestAction, mode, setMode, setAskItems } = useAiPanel();
  const status = useAiStatus();
  // Review and Generate show their results here; Explain runs on the run page.
  const [view, setView] = useState<'chat' | 'history' | 'review-workflow' | 'generate-tests'>(
    'chat',
  );
  // A new chat remounts the chat view; an opened conversation seeds it.
  const [chatKey, setChatKey] = useState(0);
  const [opened, setOpened] = useState<AiConversationDetail | null>(null);
  const [usePage, setUsePage] = useState(true);
  const checkboxId = useId();
  // Another page's object is used again until it's turned off.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the object changes.
  useEffect(() => {
    setUsePage(true);
    setView((v) => (v === 'review-workflow' || v === 'generate-tests' ? 'chat' : v));
  }, [subject?.kind, subject?.id]);
  const pick = (f: AiFeature) =>
    f === 'review-workflow' || f === 'generate-tests' ? setView(f) : requestAction(f);

  const newChat = () => {
    setOpened(null);
    setView('chat');
    setChatKey((k) => k + 1);
  };
  const actions = actionsFor(subject);

  let body: ReactNode;
  if (status.isPending) body = <Skeleton className="m-4 h-24" />;
  else if (status.isError)
    body = (
      <div className="p-4">
        <FormAlert message={formErrorMessage(status.error)} />
      </div>
    );
  else if (mode === 'help') body = <AskView status={status.data} />;
  else if (!status.data.available)
    body = (
      <div className="p-4">
        <AiUnavailable status={status.data} />
      </div>
    );
  else if (view === 'review-workflow' && subject?.kind === 'workflow')
    body = (
      <ReviewFindings
        workflowId={subject.id}
        version={subject.version ?? 1}
        stepNumbers={Object.fromEntries((subject.stepIds ?? []).map((id, i) => [id, i + 1]))}
      />
    );
  else if (view === 'generate-tests' && subject?.kind === 'api')
    body = <GenerateTests apiId={subject.id} operationId={subject.operationId ?? subject.label} />;
  else if (view === 'history')
    body = (
      <ConversationList
        onOpen={(c) => {
          setOpened(c);
          setView('chat');
          setChatKey((k) => k + 1);
        }}
      />
    );
  else
    body = (
      <>
        {subject || actions.length ? (
          <div className="grid gap-2 border-b border-border px-4 py-3">
            {subject ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={
                    usePage
                      ? 'truncate rounded-full border border-primary px-2.5 py-0.5 text-xs font-medium text-text'
                      : 'truncate rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-text line-through'
                  }
                >
                  About: {subject.label}
                </span>
                <label
                  htmlFor={checkboxId}
                  className="flex min-h-6 items-center gap-1.5 text-xs text-muted-text"
                >
                  <input
                    id={checkboxId}
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={!usePage}
                    onChange={(e) => setUsePage(!e.target.checked)}
                  />
                  Don't use this page
                </label>
              </div>
            ) : null}
            {actions.length ? (
              <div className="flex flex-wrap gap-2">
                {actions.map((f) => (
                  <Button key={f} size="sm" variant="outline" onClick={() => pick(f)}>
                    <Sparkles aria-hidden="true" />
                    {ACTION_LABELS[f]}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <ChatView
          key={chatKey}
          subject={subject && usePage ? subject : null}
          provider={status.data.provider}
          initial={opened ? { conversationId: opened.id, messages: opened.messages } : undefined}
        />
      </>
    );

  return (
    <>
      <SheetHeader className="flex-row items-center gap-2 border-b border-border px-4 py-3 pr-12">
        <SheetTitle className="flex flex-1 items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          AI assistant
        </SheetTitle>
        <SheetDescription className="sr-only">
          Ask about the page you're on. Prompts go to the instance's AI provider with secrets
          removed.
        </SheetDescription>
        <fieldset className="flex overflow-hidden rounded-md border border-border">
          <legend className="sr-only">Mode</legend>
          {(['assistant', 'help'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={
                mode === m
                  ? 'min-h-6 bg-surface-hover px-2 text-xs font-semibold text-text'
                  : 'min-h-6 px-2 text-xs text-muted-text hover:text-text'
              }
            >
              {m === 'assistant' ? 'Assistant' : 'Help'}
            </button>
          ))}
        </fieldset>
        {status.data?.available && mode === 'help' ? (
          <Button size="sm" variant="ghost" onClick={() => setAskItems(() => [])}>
            <Plus aria-hidden="true" />
            New question
          </Button>
        ) : null}
        {status.data?.available && mode === 'assistant' ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={view === 'history'}
              onClick={() => setView(view === 'history' ? 'chat' : 'history')}
            >
              <History aria-hidden="true" />
              History
            </Button>
            <Button size="sm" variant="ghost" onClick={newChat}>
              <Plus aria-hidden="true" />
              New chat
            </Button>
          </>
        ) : null}
      </SheetHeader>
      {body}
    </>
  );
}
