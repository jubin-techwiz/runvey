import { type ApiDraft, type Environment, PreviewRunResult } from '@runvey/contracts';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { isProductionConfirm } from '@/runs/start-run.ts';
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

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

// Tries the kept calls against the environment. Only GET is sent at first; "Run every call"
// asks before sending the calls that change data.
export function PreviewBar({
  draft,
  values,
  environment,
  workspaceId,
  result,
  onResult,
}: {
  draft: ApiDraft;
  values: Record<string, string>;
  environment: Environment | null;
  workspaceId: string | null;
  result: PreviewRunResult | null;
  onResult: (result: PreviewRunResult) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [askingAll, setAskingAll] = useState(false);
  const [askingProduction, setAskingProduction] = useState<boolean | null>(null);
  const mutating = draft.calls.filter((c) => c.include && !SAFE.has(c.method)).length;
  const held = result?.results.some(
    (r) => r.state === 'not-run' && r.reason?.startsWith('Changes data'),
  );

  const send = async (all: boolean, production: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
      onResult(
        await api('POST', '/api-drafts/preview-run', {
          schema: PreviewRunResult,
          body: {
            draft,
            environmentId: environment?.id ?? null,
            values: typed,
            ...(all ? { confirmedMutating: true } : {}),
            ...(production ? { confirmProduction: true } : {}),
          },
          workspaceId,
        }),
      );
    } catch (err) {
      if (isProductionConfirm(err) && !production) setAskingProduction(all);
      else setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const start = (all: boolean) =>
    environment?.protected ? setAskingProduction(all) : void send(all, false);

  const passed = result?.results.filter((r) => r.state === 'passed').length ?? 0;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy} onClick={() => start(false)}>
          <Play aria-hidden="true" />
          Preview run
        </Button>
        {held ? (
          <Button variant="outline" disabled={busy} onClick={() => setAskingAll(true)}>
            Run every call
          </Button>
        ) : null}
        <span className="text-sm text-muted-text" aria-live="polite">
          {busy
            ? 'Sending…'
            : result
              ? result.missingSecrets.length > 0
                ? `Nothing was sent: give ${result.missingSecrets.map((n) => `{{${n}}}`).join(', ')} a value first.`
                : `${passed} of ${result.results.length} passed`
              : `GET calls only, on ${environment?.name ?? 'no environment'}.`}
        </span>
      </div>
      <FormAlert message={failure} />

      <AlertDialog open={askingAll} onOpenChange={setAskingAll}>
        <AlertDialogContent>
          <AlertDialogTitle>Send every call?</AlertDialogTitle>
          <AlertDialogDescription>
            {mutating} {mutating === 1 ? 'call changes' : 'calls change'} data (POST, PUT, PATCH or
            DELETE). They really run on {environment?.name ?? 'the hosts they were recorded on'}.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => start(true)}>Send every call</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {askingProduction !== null ? (
        <RunConfirmDialog
          open
          onOpenChange={(open) => (open ? null : setAskingProduction(null))}
          environment={environment}
          method=""
          url="the selected API calls"
          verb="Send"
          onConfirm={() => {
            const all = askingProduction;
            setAskingProduction(null);
            void send(all, true);
          }}
        />
      ) : null}
    </div>
  );
}
