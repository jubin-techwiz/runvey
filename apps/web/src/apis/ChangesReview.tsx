import {
  type ApiSource,
  type ChangedEndpoint,
  ImportResult,
  type ReimportPreview,
  type RemovedEndpoint,
} from '@runvey/contracts';
import { GitCompareArrows } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { MethodBadge } from './MethodBadge.tsx';

type Item = { key: string; method: string; path: string; note: ReactNode };

const changed = (c: ChangedEndpoint): Item => ({
  key: `c:${c.method} ${c.path}`,
  method: c.method,
  path: c.path,
  note: c.details.map((d) => d.message).join(' '),
});
const removed = (r: RemovedEndpoint): Item => ({
  key: `r:${r.method} ${r.path}`,
  method: r.method,
  path: r.path,
  note: (
    <>
      <span className="font-medium text-danger">Removed.</span> Endpoint no longer in the
      definition.
    </>
  ),
});

export const changeCount = (p: ReimportPreview) =>
  p.changes.counts.added + p.changes.counts.removed + p.changes.counts.changed;

function Group({ title, items }: { title: string; items: Item[] }) {
  if (items.length === 0) return null;
  const id = `changes-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <h3 id={id} className="text-sm font-semibold text-text">
        {title}
      </h3>
      <ul
        aria-labelledby={id}
        className="grid divide-y divide-border rounded-lg border border-border"
      >
        {items.map((item) => (
          <li key={item.key} className="grid gap-1 px-4 py-2.5 text-sm">
            <span className="flex items-center gap-2">
              <MethodBadge method={item.method} />
              <code className="break-all font-mono text-text">{item.path}</code>
            </span>
            <span className="text-muted-text">{item.note}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const minutesLeft = (iso: string) =>
  Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));

// What a re-import would change, breaking first, before anything is replaced.
export function ChangesReview({
  source,
  preview,
  onReimport,
  onApplied,
  onDiscard,
}: {
  source: ApiSource;
  preview: ReimportPreview | null;
  onReimport: () => void;
  onApplied: (result: ImportResult) => void;
  onDiscard: () => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const [keepEdited, setKeepEdited] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!preview)
    return (
      <EmptyState
        icon={GitCompareArrows}
        title="No comparison yet"
        body="Re-import to compare the latest definition with what's imported. Nothing changes until you apply it."
        action={<Button onClick={onReimport}>Re-import</Button>}
      />
    );

  const c = preview.changes;
  if (c.unchanged)
    return (
      <EmptyState
        icon={GitCompareArrows}
        title="No changes"
        body={`The definition matches what's imported in ${source.name}.`}
        action={
          <Button variant="outline" onClick={onDiscard}>
            Close
          </Button>
        }
      />
    );

  const breaking = [
    ...c.removed.map(removed),
    ...c.changed.filter((x) => x.level === 'breaking').map(changed),
  ];
  const nonBreaking = [
    ...c.added.map((a) => ({
      key: `a:${a.method} ${a.path}`,
      method: a.method,
      path: a.path,
      note: 'New endpoint.',
    })),
    ...c.changed.filter((x) => x.level === 'non-breaking').map(changed),
  ];
  const info = c.changed.filter((x) => x.level === 'info').map(changed);
  const total = changeCount(preview);
  const title = `Re-import found ${total} ${total === 1 ? 'change' : 'changes'}`;

  const apply = async () => {
    setFailure(null);
    setBusy(true);
    try {
      const result = await api('POST', `/sources/${encodeURIComponent(source.id)}/reimport/apply`, {
        body: { previewId: preview.previewId, keepEdited },
        schema: ImportResult,
        workspaceId,
      });
      onApplied(result);
    } catch (err) {
      if (isApiError(err) && err.code === 'GONE') setExpired(true);
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={title} className="grid gap-5">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold text-text">{title}</h2>
        <p className="flex flex-wrap gap-x-3 text-sm text-muted-text">
          <span className="font-medium text-danger">{breaking.length} breaking</span>
          <span>{nonBreaking.length} non-breaking</span>
          <span>{info.length} info</span>
          <span>· this preview expires in {minutesLeft(preview.expiresAt)} minutes</span>
        </p>
      </div>
      {preview.warnings.map((w) => (
        <p key={w} className="text-sm text-warning">
          {w}
        </p>
      ))}
      <Group title="Breaking" items={breaking} />
      {breaking.length > 0 ? (
        <p className="-mt-3 text-xs text-muted-text">
          Tests that use these endpoints will be listed here once tests arrive.
        </p>
      ) : null}
      <Group title="Non-breaking" items={nonBreaking} />
      <Group title="Info" items={info} />
      {c.truncated ? (
        <p className="text-xs text-muted-text">
          Some lists were shortened; the counts are complete.
        </p>
      ) : null}
      {c.edited.length > 0 ? (
        <div className="flex items-start gap-3 rounded-lg border border-border p-3">
          <input
            id="keep-edits"
            type="checkbox"
            aria-describedby="keep-edits-note"
            className="mt-0.5 size-4 accent-primary"
            checked={keepEdited}
            onChange={(e) => setKeepEdited(e.currentTarget.checked)}
          />
          <div className="grid gap-0.5 text-sm">
            <label htmlFor="keep-edits" className="font-medium text-text">
              Keep my edits
            </label>
            <p id="keep-edits-note" className="text-muted-text">
              {c.edited.length} {c.edited.length === 1 ? 'endpoint' : 'endpoints'} you edited in
              Runvey (
              {c.edited
                .slice(0, 3)
                .map((e) => `${e.method} ${e.path}`)
                .join(', ')}
              ) {keepEdited ? 'keep your version.' : "take the definition's version."}
            </p>
          </div>
        </div>
      ) : null}
      <FormAlert message={failure} />
      <div className="flex gap-2">
        {expired ? (
          <Button onClick={onReimport}>Compare again</Button>
        ) : (
          <Button disabled={busy} onClick={() => void apply()}>
            {busy ? 'Applying…' : 'Apply changes'}
          </Button>
        )}
        <Button variant="outline" onClick={onDiscard}>
          Discard
        </Button>
      </div>
    </section>
  );
}
