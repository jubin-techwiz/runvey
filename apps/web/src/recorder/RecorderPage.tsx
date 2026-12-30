import { OkResponse, Recording } from '@runvey/contracts';
import { Link, useBlocker } from '@tanstack/react-router';
import { ChevronRight, Circle, Square, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspace, useEnvironments } from '@/api/queries.ts';
import { ApiDraftDialog, type DraftSource } from '@/api-draft/ApiDraftDialog.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { LiveView } from '@/live/LiveView.tsx';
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
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { ActionList } from './ActionList.tsx';
import { ReviewWizard } from './review/ReviewWizard.tsx';
import { type ClosedReason, useRecordingStream } from './use-recording-stream.ts';

const CLOSED: Record<ClosedReason, string> = {
  discarded: 'The recording was discarded.',
  expired: 'The recording closed after 3 hours. Start a new one.',
  'browser-closed': 'The browser closed, so the recording ended. Start a new one.',
};

const countText = (n: number) => `${n} ${n === 1 ? 'action' : 'actions'}`;

// Record in browser: open a page in Runvey's browser, use it through the live view, and each
// action is captured. Stopping opens the review.
export function RecorderPage() {
  useDocumentTitle('Record in browser');
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? null;
  const environments = useEnvironments();
  const selected = useCurrentEnvironment();
  const [startUrl, setStartUrl] = useState('');
  const [environmentChoice, setEnvironmentChoice] = useState<string | null>(null);
  const environmentId = environmentChoice ?? selected?.id ?? '';
  const environment = environments.data?.environments.find((e) => e.id === environmentId);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [stopped, setStopped] = useState<Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [draftSource, setDraftSource] = useState<DraftSource | null>(null);
  const stream = useRecordingStream(recording && !stopped ? recording.id : null, workspaceId);
  const finished = stopped ?? stream.stopped;
  const recordingNow = recording !== null && finished === null && stream.closed === null;

  const events = stream.events.map((e) => (removed.has(e.seq) ? { ...e, removed: true } : e));
  const count = events.filter((e) => !e.removed).length;

  const discard = async (id: string) => {
    await api('DELETE', `/recordings/${encodeURIComponent(id)}`, {
      schema: OkResponse,
      workspaceId,
    }).catch(() => {});
  };

  // Leaving while recording asks first; leaving discards it, so its browser closes now.
  const blocker = useBlocker({
    shouldBlockFn: () => recordingNow,
    enableBeforeUnload: () => recordingNow,
    withResolver: true,
  });

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      const next = await api('POST', '/recordings', {
        schema: Recording,
        body: { startUrl: startUrl.trim(), environmentId: environmentId || null },
        workspaceId,
      });
      setRemoved(new Set());
      setStopped(null);
      setRecording(next);
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!recording) return;
    setBusy(true);
    setFailure(null);
    try {
      setStopped(
        await api('POST', `/recordings/${encodeURIComponent(recording.id)}/stop`, {
          schema: Recording,
          workspaceId,
        }),
      );
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (seq: number) => {
    if (!recording) return;
    setRemoved((s) => new Set(s).add(seq));
    try {
      await api('DELETE', `/recordings/${encodeURIComponent(recording.id)}/events/${seq}`, {
        schema: OkResponse,
        workspaceId,
      });
    } catch (err) {
      setRemoved((s) => {
        const next = new Set(s);
        next.delete(seq);
        return next;
      });
      setFailure(formErrorMessage(err));
    }
  };

  const reset = () => {
    setRecording(null);
    setStopped(null);
    setFailure(null);
  };

  return (
    <div className="grid gap-4 px-6 py-5">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-text">
        <Link to="/tests" className="hover:underline">
          Tests
        </Link>
        <ChevronRight aria-hidden="true" className="size-3" />
        <span>Record in browser</span>
      </nav>

      {!recording ? (
        <form onSubmit={(e) => void start(e)} className="grid max-w-xl gap-4">
          <h1 className="text-lg font-semibold">Record in browser</h1>
          <p className="text-sm text-muted-text">
            Runvey opens the page in its own browser. Use it through the live view; each click,
            typed value and choice becomes an action you can review before saving.
          </p>
          <FormField label="Start URL" hint="The page the recording opens first.">
            <Input
              type="url"
              required
              className="font-mono"
              placeholder={environment?.baseUrl ?? 'https://'}
              value={startUrl}
              onChange={(e) => setStartUrl(e.currentTarget.value)}
            />
          </FormField>
          <FormField
            label="Environment"
            hint="Typed values that match its variables become {{variables}} in the review."
          >
            <NativeSelect
              value={environmentId}
              onChange={(e) => setEnvironmentChoice(e.currentTarget.value)}
            >
              <option value="">No environment</option>
              {(environments.data?.environments ?? []).map((env) => (
                <option key={env.id} value={env.id}>
                  {env.protected ? `${env.name} (production)` : env.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormAlert message={failure} />
          <Button type="submit" className="justify-self-start" disabled={busy}>
            <Circle aria-hidden="true" className="fill-current" />
            Start recording
          </Button>
        </form>
      ) : finished ? (
        <section aria-labelledby="review-title" className="grid gap-2">
          <h1 id="review-title" className="text-lg font-semibold">
            Review the recording
          </h1>
          <p className="text-sm text-muted-text">
            {countText(finished.events.filter((e) => !e.removed).length)} captured from{' '}
            <span className="font-mono">{finished.startUrl}</span>.
          </p>
          <ReviewWizard
            recording={finished}
            workspaceId={workspaceId}
            onDiscarded={reset}
            onApiWorkflow={() => setDraftSource({ kind: 'recording', recordingId: finished.id })}
          />
          <ApiDraftDialog
            source={draftSource}
            workspaceId={workspaceId}
            onOpenChange={(open) => (open ? null : setDraftSource(null))}
          />
        </section>
      ) : stream.closed ? (
        <section className="grid max-w-xl gap-3">
          <h1 className="text-lg font-semibold">Recording ended</h1>
          <p role="alert" className="text-sm">
            {CLOSED[stream.closed]}
          </p>
          <Button className="justify-self-start" onClick={reset}>
            Start again
          </Button>
        </section>
      ) : (
        <section aria-labelledby="recording-title" className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 id="recording-title" className="flex items-center gap-2 text-lg font-semibold">
              <Circle aria-hidden="true" className="size-3 fill-danger text-danger" />
              Recording
            </h1>
            <span className="font-mono text-sm text-muted-text">{recording.startUrl}</span>
            <span className="text-sm text-muted-text" aria-live="polite">
              {countText(count)}
            </span>
            <span className="ml-auto flex gap-2">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  void discard(recording.id);
                  reset();
                }}
              >
                <Trash2 aria-hidden="true" />
                Discard
              </Button>
              <Button disabled={busy} onClick={() => void stop()}>
                <Square aria-hidden="true" />
                Stop recording
              </Button>
            </span>
          </div>
          <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
            Whatever you type is captured. Record with a test account.
          </p>
          <FormAlert message={failure} />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
            {workspaceId ? (
              <LiveView
                url={`/api/live/recordings/${encodeURIComponent(recording.id)}?workspace=${encodeURIComponent(workspaceId)}`}
                interactive
              />
            ) : null}
            <ActionList events={events} onRemove={(seq) => void remove(seq)} />
          </div>
        </section>
      )}

      <AlertDialog open={blocker.status === 'blocked'}>
        <AlertDialogContent>
          <AlertDialogTitle>Leave and discard the recording?</AlertDialogTitle>
          <AlertDialogDescription>
            The recording is still open. Leaving closes its browser and drops the {countText(count)}{' '}
            captured so far.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Keep recording</AlertDialogCancel>
            <AlertDialogAction
              className="bg-danger text-danger-foreground hover:bg-danger/90"
              onClick={() => {
                if (recording) void discard(recording.id);
                blocker.proceed?.();
              }}
            >
              Leave and discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
