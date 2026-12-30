import { type BrowserScreenshot, WORKSPACE_HEADER } from '@runvey/contracts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/dialog.tsx';

const KIND_LABELS: Record<BrowserScreenshot['kind'], string> = {
  action: 'after action',
  failure: 'when action',
  final: 'at the end',
  named: 'named',
};

// "after action 2, Click": where in the step a screenshot was taken.
export function shotLabel(s: BrowserScreenshot): string {
  if (s.actionIndex === null) return `${KIND_LABELS[s.kind]}, ${s.name}`;
  const where = s.kind === 'failure' ? 'when action' : 'after action';
  return `${where} ${s.actionIndex + 1}${s.kind === 'failure' ? ' failed' : ''}, ${s.name}`;
}

// A screenshot as an object URL. An <img src> can't send the workspace header, so the picture
// is fetched like any API call and shown from memory; the URL is let go when it's not shown.
export function useScreenshotUrl(
  runId: string,
  n: number | null,
  workspaceId: string | null,
): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({
    url: null,
    failed: false,
  });
  useEffect(() => {
    if (n === null) return;
    const controller = new AbortController();
    let url: string | null = null;
    setState({ url: null, failed: false });
    fetch(`/api/runs/${encodeURIComponent(runId)}/screenshots/${n}`, {
      credentials: 'same-origin',
      headers: workspaceId ? { [WORKSPACE_HEADER]: workspaceId } : {},
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        url = URL.createObjectURL(await res.blob());
        setState({ url, failed: false });
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name !== 'AbortError') setState({ url: null, failed: true });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [runId, n, workspaceId]);
  return state;
}

function Picture({
  runId,
  shot,
  workspaceId,
  className,
}: {
  runId: string;
  shot: BrowserScreenshot;
  workspaceId: string | null;
  className?: string;
}) {
  const { url, failed } = useScreenshotUrl(runId, shot.n, workspaceId);
  if (failed)
    return (
      <span className="grid aspect-[1280/800] place-items-center text-xs text-muted-text">
        Couldn't load this screenshot.
      </span>
    );
  if (!url) return <span className="block aspect-[1280/800] animate-pulse bg-surface-hover" />;
  return <img src={url} alt={`Screenshot ${shot.n}: ${shot.name}`} className={className} />;
}

// The step's screenshots in order; one opens full size, and the arrow keys step through them.
export function Filmstrip({
  runId,
  screenshots,
  workspaceId,
  openN,
  onOpenN,
}: {
  runId: string;
  screenshots: BrowserScreenshot[];
  workspaceId: string | null;
  openN: number | null;
  onOpenN: (n: number | null) => void;
}) {
  const at = screenshots.findIndex((s) => s.n === openN);
  const shown = at >= 0 ? screenshots[at] : undefined;
  const go = (by: number) => {
    const next = screenshots[at + by];
    if (next) onOpenN(next.n);
  };
  // The arrow keys step through while one is open. (On the dialog itself, Radix calls the
  // handler from two of its layers, so each press would count twice.)
  const goRef = useRef(go);
  goRef.current = go;
  const open = shown !== undefined;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') goRef.current(1);
      else if (e.key === 'ArrowLeft') goRef.current(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (screenshots.length === 0)
    return (
      <p className="text-sm text-muted-text">
        No screenshots. A failed action always takes one; Settings can add one after every action.
      </p>
    );
  return (
    <>
      <ol aria-label="Screenshots" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {screenshots.map((s) => (
          <li key={s.n}>
            <button
              type="button"
              aria-label={`Screenshot ${s.n}: ${shotLabel(s)}`}
              onClick={() => onOpenN(s.n)}
              className="grid w-full gap-1 rounded-md border border-border p-1 text-left text-xs outline-none hover:bg-surface-hover focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Picture
                runId={runId}
                shot={s}
                workspaceId={workspaceId}
                className="w-full rounded-sm"
              />
              <span className={s.kind === 'failure' ? 'text-danger' : 'text-muted-text'}>
                {s.n} · {shotLabel(s)}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-text">
        Screenshots are pictures, so a secret shown on the page can't be hidden in them. Password
        fields show as dots.
      </p>
      <Dialog open={shown !== undefined} onOpenChange={(open) => (open ? null : onOpenN(null))}>
        {shown ? (
          <DialogContent className="sm:max-w-5xl">
            <DialogTitle>
              Screenshot {at + 1} of {screenshots.length}
            </DialogTitle>
            <DialogDescription>
              {shotLabel(shown)}. Use the arrow keys to step through.
            </DialogDescription>
            <Picture
              key={shown.n}
              runId={runId}
              shot={shown}
              workspaceId={workspaceId}
              className="w-full rounded-md border border-border"
            />
            <div className="flex justify-between">
              <Button variant="outline" size="sm" disabled={at <= 0} onClick={() => go(-1)}>
                <ChevronLeft aria-hidden="true" />
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={at >= screenshots.length - 1}
                onClick={() => go(1)}
              >
                Next
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
