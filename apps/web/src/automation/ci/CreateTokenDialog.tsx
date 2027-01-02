import { type ApiTokenScope, CreatedApiToken, TOKEN_SHOWN_ONCE } from '@runvey/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { CheckboxField, FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';

const EXPIRIES = [
  { value: '30', label: 'In 30 days' },
  { value: '90', label: 'In 90 days' },
  { value: '365', label: 'In 365 days' },
  { value: 'never', label: 'Never' },
] as const;
type Expiry = (typeof EXPIRIES)[number]['value'];

// Create a token, then show its secret once. The secret lives only in this dialog's state:
// closing the dialog unmounts it, so it's gone from the page.
export function CreateTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open ? <CreateToken onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function CreateToken({ onDone }: { onDone: () => void }) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiTokenScope>('run');
  const [allowProduction, setAllowProduction] = useState(false);
  const [expiry, setExpiry] = useState<Expiry>('90');
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      api('POST', '/api-tokens', {
        schema: CreatedApiToken,
        body: {
          name: name.trim(),
          scope,
          expiresInDays: expiry === 'never' ? null : Number(expiry),
          allowProduction,
        },
        workspaceId,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['api-tokens', workspaceId] }),
  });

  if (create.data) {
    const { secret, token } = create.data;
    return (
      <div className="grid gap-4">
        <DialogTitle>{`Token for ${token.name}`}</DialogTitle>
        <p className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          {TOKEN_SHOWN_ONCE}
        </p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs break-all">
            {secret}
          </code>
          <Button
            type="button"
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(secret).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy token'}
          </Button>
        </div>
        <DialogDescription>
          {`Scope ${token.scope === 'run' ? 'Run' : 'Read'} · ${
            token.expiresAt ? `expires in ${expiry} days` : 'never expires'
          }. Save it as the CI secret `}
          <code className="font-mono">RUNVEY_TOKEN</code>.
        </DialogDescription>
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            Done
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !create.isPending) create.mutate();
      }}
    >
      <DialogTitle>Create a token</DialogTitle>
      <DialogDescription className="sr-only">
        A token lets a CI pipeline start runs in this workspace.
      </DialogDescription>
      <FormAlert message={create.error ? formErrorMessage(create.error) : null} />
      <FormField
        label="Name"
        hint="Say where it's used, so you know what breaks when you revoke it."
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          placeholder="GitHub Actions · web app"
        />
      </FormField>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Scope</legend>
        {(
          [
            { id: 'run', label: 'Run', note: 'Start runs and read their results.' },
            { id: 'read', label: 'Read', note: 'Read runs and results only.' },
          ] as const
        ).map((o) => (
          <div key={o.id} className="flex items-start gap-2.5">
            <input
              id={`scope-${o.id}`}
              type="radio"
              name="token-scope"
              className="mt-0.5 size-4 accent-primary"
              checked={scope === o.id}
              onChange={() => setScope(o.id)}
              aria-describedby={`scope-${o.id}-note`}
            />
            <div className="grid gap-0.5">
              <label htmlFor={`scope-${o.id}`} className="text-sm font-medium">
                {o.label}
              </label>
              <p id={`scope-${o.id}-note`} className="text-xs text-muted-text">
                {o.note}
              </p>
            </div>
          </div>
        ))}
      </fieldset>
      <CheckboxField
        id="token-allow-production"
        label="Allow runs on protected environments"
        note="Without this, a run on Production is refused."
        checked={allowProduction}
        onChange={(e) => setAllowProduction(e.target.checked)}
      />
      <FormField
        label="Expires"
        hint={expiry === 'never' ? 'It stays valid until someone revokes it.' : undefined}
      >
        <NativeSelect value={expiry} onChange={(e) => setExpiry(e.target.value as Expiry)}>
          {EXPIRIES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          {create.isPending ? 'Creating…' : 'Create token'}
        </Button>
      </DialogFooter>
    </form>
  );
}
