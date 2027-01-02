import { type ReactNode, useEffect, useRef } from 'react';

export type MessageItem = { id: string; role: 'user' | 'assistant'; content: string };

// A conversation as a list: the person's messages as bubbles, replies as the caller draws them.
// It follows the newest text as it streams.
export function MessageList<T extends MessageItem>({
  items,
  renderAssistant,
  empty,
  label = 'Conversation',
}: {
  items: T[];
  renderAssistant: (item: T) => ReactNode;
  empty: ReactNode;
  label?: string;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the newest text as it streams.
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [items]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {items.length === 0 ? (
        empty
      ) : (
        <ol className="grid gap-4" aria-label={label}>
          {items.map((item) => (
            <li key={item.id}>
              {item.role === 'user' ? (
                <p className="ml-8 rounded-lg bg-surface-hover px-3 py-2 text-sm whitespace-pre-wrap text-text">
                  {item.content}
                </p>
              ) : (
                renderAssistant(item)
              )}
            </li>
          ))}
        </ol>
      )}
      <div ref={bottom} />
    </div>
  );
}
