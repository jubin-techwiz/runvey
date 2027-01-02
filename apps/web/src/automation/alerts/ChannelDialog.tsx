import {
  type AlertChannel,
  AlertChannel as AlertChannelSchema,
  AlertTestResult,
  EMAIL_NEEDS_SMTP,
  MAX_ALERT_RECIPIENTS,
  OkResponse,
  type WebhookFormat,
} from '@runvey/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { Button } from '@/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { Input } from '@/ui/input.tsx';
import { Textarea } from '@/ui/textarea.tsx';

export type ChannelKind = WebhookFormat | 'email';

export const KIND_LABEL: Record<ChannelKind, string> = {
  slack: 'Slack',
  teams: 'Microsoft Teams',
  generic: 'Webhook',
  email: 'Email',
};

const KIND_NOTE: Record<ChannelKind, string> = {
  slack: 'Posts to a Slack channel through an incoming webhook.',
  teams: 'Posts a card to a Teams channel through a workflow webhook.',
  generic: "Sends Runvey's JSON to any address you choose.",
  email: `Sends an email to up to ${MAX_ALERT_RECIPIENTS} people.`,
};

const URL_HELP: Record<WebhookFormat, string> = {
  slack:
    'From Slack: an incoming webhook for the channel. It starts with https://hooks.slack.com/.',
  teams: 'From Teams: a workflow that posts to a channel when a webhook request is received.',
  generic: 'Runvey sends a POST with a JSON body to this address.',
};

export const kindOf = (c: AlertChannel): ChannelKind =>
  c.type === 'email' ? 'email' : (c.format ?? 'generic');

const KINDS: ChannelKind[] = ['slack', 'teams', 'generic', 'email'];

const recipientsOf = (text: string) =>
  text
    .split(/[\n,]/)
    .map((r) => r.trim())
    .filter(Boolean);

// Add a channel, or edit one (channel given). A saved webhook URL is never shown again:
// leaving the field empty keeps it.
export function ChannelDialog({
  open,
  onOpenChange,
  channel,
  emailAvailable,
  usedBy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channel: AlertChannel | null;
  emailAvailable: boolean;
  usedBy: number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {open ? (
          <ChannelForm
            key={channel?.id ?? 'new'}
            channel={channel}
            emailAvailable={emailAvailable}
            usedBy={usedBy}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ChannelForm({
  channel,
  emailAvailable,
  usedBy,
  onDone,
}: {
  channel: AlertChannel | null;
  emailAvailable: boolean;
  usedBy: number;
  onDone: () => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const idBase = useId();
  const [kind, setKind] = useState<ChannelKind>(channel ? kindOf(channel) : 'slack');
  const [name, setName] = useState(channel?.name ?? '');
  const [url, setUrl] = useState('');
  const [recipients, setRecipients] = useState(channel?.recipients.join('\n') ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isEmail = kind === 'email';
  const list = recipientsOf(recipients);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['alert-channels', workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] }),
    ]);

  const save = useMutation({
    mutationFn: () => {
      const body = channel
        ? {
            name: name.trim(),
            ...(isEmail
              ? { email: { recipients: list } }
              : { webhook: { format: kind, ...(url.trim() ? { url: url.trim() } : {}) } }),
          }
        : isEmail
          ? { type: 'email', name: name.trim(), email: { recipients: list } }
          : { type: 'webhook', name: name.trim(), webhook: { url: url.trim(), format: kind } };
      return channel
        ? api('PATCH', `/alert-channels/${encodeURIComponent(channel.id)}`, {
            schema: AlertChannelSchema,
            body,
            workspaceId,
          })
        : api('POST', '/alert-channels', { schema: AlertChannelSchema, body, workspaceId });
    },
    onSuccess: async (saved) => {
      await refresh();
      toast(channel ? `Saved ${saved.name}.` : `Added ${saved.name}. Pick it on a schedule.`);
      onDone();
    },
  });
  const sendTest = useMutation({
    mutationFn: (id: string) =>
      api('POST', `/alert-channels/${encodeURIComponent(id)}/test`, {
        schema: AlertTestResult,
        workspaceId,
      }),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api('DELETE', `/alert-channels/${encodeURIComponent(id)}`, {
        schema: OkResponse,
        workspaceId,
      }),
    onSuccess: async () => {
      await refresh();
      toast(`Deleted ${channel?.name ?? 'the channel'}.`);
      onDone();
    },
  });

  const canSave =
    name.trim() !== '' &&
    (isEmail
      ? list.length > 0 && list.length <= MAX_ALERT_RECIPIENTS
      : channel !== null || url.trim() !== '') &&
    !save.isPending;
  const error = save.error ?? remove.error;
  // An existing channel keeps its type; a webhook may change its format.
  const kindDisabled = (k: ChannelKind) =>
    (k === 'email' && !emailAvailable && channel?.type !== 'email') ||
    (channel !== null && (k === 'email') !== (channel.type === 'email'));

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) save.mutate();
      }}
    >
      <DialogTitle>{channel ? `Edit ${channel.name}` : 'Add a channel'}</DialogTitle>
      <DialogDescription className="sr-only">Where a schedule sends its alerts.</DialogDescription>
      <FormAlert message={error ? formErrorMessage(error) : null} />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Type</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {KINDS.map((k) => {
            const id = `${idBase}-${k}`;
            const note = k === 'email' && !emailAvailable ? EMAIL_NEEDS_SMTP : KIND_NOTE[k];
            return (
              <div
                key={k}
                className="flex items-start gap-2.5 rounded-md border border-border p-3 has-[:checked]:border-primary has-[:disabled]:opacity-60"
              >
                <input
                  id={id}
                  type="radio"
                  name="channel-kind"
                  className="mt-0.5 size-4 accent-primary"
                  checked={kind === k}
                  disabled={kindDisabled(k)}
                  onChange={() => setKind(k)}
                  aria-describedby={`${id}-note`}
                />
                <div className="grid gap-0.5">
                  <label htmlFor={id} className="text-sm font-medium text-text">
                    {KIND_LABEL[k]}
                  </label>
                  <p id={`${id}-note`} className="text-xs text-muted-text">
                    {note}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>
      <FormField label="Name">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          placeholder={isEmail ? 'QA leads' : '#qa-alerts'}
        />
      </FormField>
      {isEmail ? (
        <FormField
          label="Recipients"
          hint={`One address per line, at most ${MAX_ALERT_RECIPIENTS}.`}
          error={
            list.length > MAX_ALERT_RECIPIENTS
              ? `That's ${list.length}. At most ${MAX_ALERT_RECIPIENTS}.`
              : undefined
          }
        >
          <Textarea
            rows={4}
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
            placeholder="lead@example.com"
            spellCheck={false}
          />
        </FormField>
      ) : (
        <FormField
          label="Webhook URL"
          hint={`${URL_HELP[kind as WebhookFormat]} Stored encrypted; only its host is shown.`}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={channel ? 'Saved, hidden' : 'https://'}
          />
        </FormField>
      )}

      {channel ? (
        <div className="grid gap-2 rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sendTest.isPending}
              onClick={() => sendTest.mutate(channel.id)}
            >
              {sendTest.isPending ? 'Sending…' : 'Send test'}
            </Button>
            <span className="text-xs text-muted-text">
              Sends a sample alert now, with the saved settings.
            </span>
          </div>
          {sendTest.data?.ok ? (
            <p role="status" className="text-sm text-success">
              Test message sent.
            </p>
          ) : sendTest.data || sendTest.error ? (
            <p role="alert" className="text-sm text-danger">
              {sendTest.data?.error ??
                (sendTest.error ? formErrorMessage(sendTest.error) : 'It didn’t arrive.')}
            </p>
          ) : null}
        </div>
      ) : null}

      {channel && confirmDelete ? (
        <div className="grid gap-2 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">
          <p>
            {usedBy > 0
              ? `${usedBy} ${usedBy === 1 ? 'schedule sends' : 'schedules send'} to ${channel.name}. Deleting it stops their alerts here.`
              : `No schedule sends to ${channel.name}. Delete it?`}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmDelete(false)}
            >
              Keep
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={remove.isPending}
              onClick={() => remove.mutate(channel.id)}
            >
              Delete
            </Button>
          </div>
        </div>
      ) : null}

      <DialogFooter className="sm:justify-between">
        {channel && !confirmDelete ? (
          <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)}>
            Delete channel
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSave}>
            {save.isPending ? 'Saving…' : 'Save channel'}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
