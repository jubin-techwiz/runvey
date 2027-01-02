import { lazy, Suspense, useMemo, useState } from 'react';
import { CheckboxField, FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { LocalNote, Segmented } from '../parts.tsx';
import type { ToolProps } from '../registry.ts';
import { normaliseJson, parseJson, structuralDiff } from './diff-lib.ts';
import { type Repaired, repair } from './repair-lib.ts';
import { StructuralList } from './StructuralList.tsx';

const DiffEditor = lazy(() => import('./DiffEditor.tsx'));

type Mode = 'text' | 'json' | 'structural';
const MODES = ['text', 'json', 'structural'] as const;
const MODE_LABELS: Record<Mode, string> = { text: 'Text', json: 'JSON', structural: 'Structural' };
type Side = 'left' | 'right';
const SIDE_WORD: Record<Side, string> = { left: 'Left', right: 'Right' };

type Seed = { left?: string; right?: string; leftLabel?: string; rightLabel?: string };
const asSeed = (v: unknown): Seed => (typeof v === 'object' && v !== null ? (v as Seed) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function DiffTool({ seed }: ToolProps) {
  const s = asSeed(seed);
  const [mode, setMode] = useState<Mode>('json');
  const [sortKeys, setSortKeys] = useState(true);
  // JSON that parses is shown formatted in the JSON modes: when it arrives, and on request.
  const format = (text: string, sort = sortKeys) => {
    const r = normaliseJson(text, { sortKeys: sort });
    return r.ok ? r.text : text;
  };
  const [left, setLeft] = useState(() => format(str(s.left)));
  const [right, setRight] = useState(() => format(str(s.right)));
  const [repairing, setRepairing] = useState<{ side: Side; result: Repaired } | null>(null);
  const set = (side: Side, text: string) => (side === 'left' ? setLeft(text) : setRight(text));
  const text = (side: Side) => (side === 'left' ? left : right);

  const formatBoth = (sort = sortKeys) => {
    setLeft(format(left, sort));
    setRight(format(right, sort));
  };
  const json = mode !== 'text';

  const parsed = useMemo(
    () => ({
      left: left.trim() ? parseJson(left) : null,
      right: right.trim() ? parseJson(right) : null,
    }),
    [left, right],
  );
  const changes =
    json && parsed.left?.ok && parsed.right?.ok
      ? structuralDiff(parsed.left.value, parsed.right.value)
      : null;
  const added = changes?.filter((c) => c.kind === 'added').length ?? 0;
  const removed = changes?.filter((c) => c.kind === 'removed').length ?? 0;
  const summary = changes
    ? changes.length === 0
      ? 'No differences'
      : [
          plural(changes.length, 'change'),
          ...(added ? [`${added} added`] : []),
          ...(removed ? [`${removed} removed`] : []),
        ].join(' · ')
    : null;

  const broken = (['left', 'right'] as const).filter((side) => {
    const p = parsed[side];
    return json && p !== null && !p.ok;
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          legend="Compare as"
          value={mode}
          options={MODES}
          labels={MODE_LABELS}
          onChange={(m) => {
            setRepairing(null);
            if (m !== 'text' && mode === 'text') formatBoth();
            setMode(m);
          }}
        />
        {json ? (
          <>
            <CheckboxField
              id="diff-sort-keys"
              label="Ignore key order"
              note="Keys are sorted before comparing."
              checked={sortKeys}
              onChange={(e) => {
                setSortKeys(e.target.checked);
                formatBoth(e.target.checked);
              }}
            />
            <Button variant="outline" size="sm" onClick={() => formatBoth()}>
              Format both
            </Button>
          </>
        ) : null}
        {mode === 'json' && summary ? (
          <span className="text-sm text-muted-text">{summary}</span>
        ) : null}
      </div>

      {broken.map((side) => {
        const p = parsed[side];
        return p && !p.ok ? (
          <div key={side} className="flex flex-wrap items-center gap-2 text-sm">
            <p className="text-danger">{`${SIDE_WORD[side]}: ${p.message}`}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRepairing({ side, result: repair(text(side)) })}
            >
              {`Repair ${side} side`}
            </Button>
          </div>
        ) : null;
      })}

      {repairing && !repairing.result.ok ? <FormAlert message={repairing.result.message} /> : null}
      {repairing?.result.ok ? (
        <output
          aria-label="Repair"
          className="grid gap-3 rounded-md border border-border bg-surface p-3"
        >
          <p className="text-sm font-medium">
            {`Repair found ${plural(repairing.result.changes.length, 'problem')} in the ${repairing.side} side`}
          </p>
          <ul className="list-disc pl-5 text-sm">
            {repairing.result.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-text">Repaired in your browser. Nothing was sent.</p>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <DiffEditor
              original={text(repairing.side)}
              modified={repairing.result.text}
              originalLabel="Before"
              modifiedLabel="After"
              language="json"
              readOnly
            />
          </Suspense>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setRepairing(null)}>
              Discard
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (repairing.result.ok) set(repairing.side, format(repairing.result.text));
                setRepairing(null);
              }}
            >
              Apply
            </Button>
          </div>
        </output>
      ) : null}

      <div className="grid gap-1">
        <div className="grid grid-cols-2 gap-2 text-xs text-muted-text">
          <p>
            <span className="font-medium text-text">Left</span>
            {s.leftLabel ? <span className="ml-1.5">{s.leftLabel}</span> : null}
          </p>
          <p>
            <span className="font-medium text-text">Right</span>
            {s.rightLabel ? <span className="ml-1.5">{s.rightLabel}</span> : null}
          </p>
        </div>
        <Suspense
          fallback={
            <Skeleton className="h-[26rem]" role="status" aria-label="Loading the editor" />
          }
        >
          <DiffEditor
            original={left}
            modified={right}
            originalLabel="Left"
            modifiedLabel="Right"
            language={json ? 'json' : 'plaintext'}
            onChange={(side, t) => {
              setRepairing(null);
              set(side === 'original' ? 'left' : 'right', t);
            }}
          />
        </Suspense>
        {json && (!left.trim() || !right.trim()) ? (
          <p className="text-xs text-muted-text">Paste JSON on both sides to compare.</p>
        ) : null}
      </div>

      {mode === 'structural' && changes ? <StructuralList changes={changes} /> : null}
      <LocalNote />
    </div>
  );
}
