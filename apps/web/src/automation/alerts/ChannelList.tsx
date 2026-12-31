import {
  type AlertChannel,
  AlertChannel as AlertChannelSchema,
  EMAIL_NEEDS_SMTP,
} from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Info, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { alertChannelsQuery, schedulesQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import { toast } from '@/components/Toaster.tsx';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';
import { ChannelDialog, KIND_LABEL, kindOf } from './ChannelDialog.tsx';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Where schedules send their alerts. Webhook addresses show as their host only.
export function ChannelList({ canWrite }: { canWrite: boolean }) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const { data, isPending, isError, refetch } = useQuery(alertChannelsQuery(workspaceId));
  const schedules = useQuery(schedulesQuery(workspaceId)).data?.schedules ?? [];
  // null: closed; 'new': adding; else the channel being edited.
  const [editing, setEditing] = useState<AlertChannel | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: (c: AlertChannel) =>
      api('PATCH', `/alert-channels/${encodeURIComponent(c.id)}`, {
        schema: AlertChannelSchema,
        body: { enabled: !c.enabled },
        workspaceId,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alert-channels', workspaceId] }),
    onError: (err) => toast(formErrorMessage(err)),
  });

  if (isPending) return <PageSkeleton />;
  if (isError)
    return (
      <ErrorState
        title="Couldn't load alert channels"
        body="Check that the server is running, then try again."
        onRetry={() => void refetch()}
      />
    );

  const usedBy = (id: string) => schedules.filter((s) => s.notify.channelIds.includes(id)).length;
  const editingChannel = editing !== 'new' ? editing : null;
  const add = canWrite ? (
    <Button onClick={() => setEditing('new')}>
      <Plus aria-hidden="true" />
      Add channel
    </Button>
  ) : null;

  return (
    <div className="grid gap-4 px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-text">
          Channels are where a schedule sends its alerts. Pick them on each schedule.
        </p>
        {data.channels.length ? add : null}
      </div>
      {data.emailAvailable ? null : (
        <p className="flex items-start gap-2 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
          {EMAIL_NEEDS_SMTP}
        </p>
      )}
      {data.channels.length === 0 ? (
        <EmptyState
          icon={BellRing}
          title="No alert channels yet"
          body="Add Slack, Microsoft Teams, a webhook or email, then pick it on a schedule."
          {...(add ? { action: add } : {})}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Type
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Sends to
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Used by
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  On
                </th>
                {canWrite ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {data.channels.map((c) => {
                const n = usedBy(c.id);
                return (
                  <tr key={c.id} className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-2.5 font-medium">
                      {c.name}
                    </th>
                    <td className="px-3 py-2.5">{KIND_LABEL[kindOf(c)]}</td>
                    <td className="px-3 py-2.5">
                      {c.type === 'email' ? (
                        <>
                          <span>{plural(c.recipients.length, 'person', 'people')}</span>
                          <span className="block text-xs text-muted-text">
                            {c.recipients[0]}
                            {c.recipients.length > 1 ? `, +${c.recipients.length - 1}` : ''}
                          </span>
                        </>
                      ) : (
                        <span className="font-mono text-xs">{c.host}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {n ? (
                        plural(n, 'schedule', 'schedules')
                      ) : (
                        <span className="text-muted-text">Not used</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {canWrite ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={c.enabled}
                          aria-label={`${c.name} on`}
                          disabled={toggle.isPending}
                          onClick={() => toggle.mutate(c)}
                          className={cn(
                            'relative h-5 w-9 rounded-full border border-border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
                            c.enabled ? 'bg-primary' : 'bg-surface',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'absolute top-0.5 size-3.5 rounded-full bg-background transition-[left]',
                              c.enabled ? 'left-4.5' : 'left-0.5',
                            )}
                          />
                        </button>
                      ) : (
                        <span>{c.enabled ? 'On' : 'Off'}</span>
                      )}
                    </td>
                    {canWrite ? (
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Edit ${c.name}`}
                          onClick={() => setEditing(c)}
                        >
                          Edit
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-text">
        Webhook addresses are stored encrypted and never shown again; only the host is listed. A
        channel sends at most 30 messages in 10 minutes, and holds back the rest with a note.
      </p>
      <ChannelDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        channel={editingChannel}
        emailAvailable={data.emailAvailable}
        usedBy={editingChannel ? usedBy(editingChannel.id) : 0}
      />
    </div>
  );
}
