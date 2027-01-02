import { AiConversationDetail, AiConversationList, OkResponse } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspace } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { formatDateTime } from '@/settings/format.ts';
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
import { Skeleton } from '@/ui/skeleton.tsx';

// Your conversations in this workspace (private to you): open one, delete one or all.
export function ConversationList({ onOpen }: { onOpen: (c: AiConversationDetail) => void }) {
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const queryClient = useQueryClient();
  const headingId = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const key = ['ai', 'conversations', workspaceId];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api('GET', '/ai/conversations', { schema: AiConversationList, workspaceId, signal }),
  });

  const attempt = async (work: () => Promise<unknown>) => {
    setFailure(null);
    try {
      await work();
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };
  const remove = (id: string | null) =>
    attempt(async () => {
      await api(
        'DELETE',
        id ? `/ai/conversations/${encodeURIComponent(id)}` : '/ai/conversations',
        {
          schema: OkResponse,
          workspaceId,
        },
      );
      await queryClient.invalidateQueries({ queryKey: key });
    });
  const open = (id: string) =>
    attempt(async () =>
      onOpen(
        await api('GET', `/ai/conversations/${encodeURIComponent(id)}`, {
          schema: AiConversationDetail,
          workspaceId,
        }),
      ),
    );

  const conversations = list.data?.conversations ?? [];
  return (
    <div className="grid gap-3 overflow-y-auto px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 id={headingId} className="flex-1 text-sm font-semibold text-text">
          Your conversations in {workspace?.name ?? 'this workspace'}
        </h3>
        {conversations.length > 0 ? (
          <Button size="sm" variant="outline" onClick={() => setConfirmAll(true)}>
            Delete all
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-text">Only you can see these.</p>
      <FormAlert message={failure} />
      {list.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : list.isError ? (
        <FormAlert message={formErrorMessage(list.error)} />
      ) : conversations.length === 0 ? (
        <p className="text-sm text-muted-text">No conversations yet.</p>
      ) : (
        <ul aria-labelledby={headingId} className="grid gap-1">
          {conversations.map((c) => (
            <li key={c.id} className="flex items-center gap-1 rounded-md hover:bg-surface-hover">
              <button
                type="button"
                onClick={() => void open(c.id)}
                className="grid min-h-10 min-w-0 flex-1 gap-0.5 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="truncate text-sm font-medium text-text">{c.title}</span>
                <span className="text-xs text-muted-text">{formatDateTime(c.updatedAt)}</span>
              </button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Delete: ${c.title}`}
                onClick={() => void remove(c.id)}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={confirmAll} onOpenChange={setConfirmAll}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete all your conversations?</AlertDialogTitle>
          <AlertDialogDescription>
            Every conversation you had with the AI in {workspace?.name ?? 'this workspace'} is
            deleted. This can't be undone.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove(null)}>Delete all</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
