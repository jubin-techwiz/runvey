import { useNavigate, useRouter } from '@tanstack/react-router';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { browserTimeZone, TimezoneCombobox } from '@/automation/schedules/TimezoneCombobox.tsx';
import { FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { CopyButton, LocalNote } from '../parts.tsx';
import type { ToolProps } from '../registry.ts';
import { useCloseTool, useDialogTool } from '../tool-dialog-state.tsx';
import { CronBuilder } from './CronBuilder.tsx';
import { type CronPick, sendToSchedule } from './cron-handoff.ts';
import {
  type Dialect,
  explain,
  fromHash,
  nextRuns,
  type Run,
  scheduleProblem,
  toHash,
  validate,
} from './cron-lib.ts';

const DEFAULT_EXPR = '0 9 * * 1-5';
const FIRST_RUNS = 6;

const isPick = (v: unknown): v is CronPick =>
  typeof v === 'object' && v !== null && 'expr' in v && typeof v.expr === 'string';

// Switching dialect adds or drops the seconds field, when the expression has the old shape.
function convert(expr: string, from: Dialect, to: Dialect): string {
  const fields = expr.trim().split(/\s+/);
  if (expr.trim().startsWith('@') || from === to) return expr;
  if (to === 'spring' && fields.length === 5) return `0 ${fields.join(' ')}`;
  if (to === 'unix' && fields.length === 6) return fields.slice(1).join(' ');
  return expr;
}

// "From Mon 29 Mar 2027 the runs are at 02:30 BST, which is 01:30 UTC."
function offsetNote(runs: Run[]): string | null {
  const first = runs[0];
  const changed = runs.find((r) => first && r.offset !== first.offset);
  if (!changed) return null;
  const [day = '', time = ''] = changed.local.split(', ');
  return `From ${day} the runs are at ${time}, which is ${changed.utc.slice(11)}.`;
}

const DST_NOTE: Record<'gap' | 'overlap', string> = {
  gap: 'Moved: this time doesn’t exist that day, as the clocks go forward.',
  overlap: 'This time happens twice as the clocks go back. It runs once, the first time.',
};

export default function CronTool({ seed }: ToolProps) {
  const router = useRouter();
  const navigate = useNavigate();
  const inDialog = useDialogTool() === 'cron-studio';
  const close = useCloseTool();

  // Seed (from a schedule form) first, then the address's hash, then defaults.
  const [initial] = useState(() => {
    const hash = fromHash(router.history.location.hash);
    if (isPick(seed)) return { expr: seed.expr, zone: seed.zone, dialect: 'unix' as Dialect };
    return {
      expr: hash.expr ?? DEFAULT_EXPR,
      zone: hash.zone ?? browserTimeZone(),
      dialect: hash.dialect ?? ('unix' as Dialect),
    };
  });
  const [expr, setExpr] = useState(initial.expr);
  const [zone, setZone] = useState(initial.zone);
  const [dialect, setDialect] = useState<Dialect>(initial.dialect);
  const [count, setCount] = useState(FIRST_RUNS);

  // The state lives in the hash only, so a reload or a shared link shows the same thing.
  useEffect(() => {
    const timer = setTimeout(() => {
      const { pathname, search, state } = router.history.location;
      const hash = `#${toHash({ expr, zone, dialect })}`;
      if (router.history.location.hash !== hash)
        router.history.replace(`${pathname}${search}${hash}`, state);
    }, 300);
    return () => clearTimeout(timer);
  }, [expr, zone, dialect, router]);

  const check = validate(expr, dialect);
  const words = check.ok ? explain(expr, dialect) : '';
  const problem = scheduleProblem(expr, zone);
  const runs = useMemo(
    () => (check.ok ? nextRuns(expr, dialect, zone, new Date(), count) : []),
    [check.ok, expr, dialect, zone, count],
  );
  const note = offsetNote(runs);

  const sendPick = () => {
    const pick = { expr: expr.trim(), zone };
    if (sendToSchedule(pick)) {
      if (inDialog) close();
      return;
    }
    void navigate({ to: '/automation/schedules/new' });
  };

  return (
    <div className="grid gap-5">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-56 flex-1">
            <FormField label="Cron expression" error={check.ok ? undefined : check.message}>
              <Input
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                className="h-10 font-mono text-base"
                maxLength={200}
                spellCheck={false}
                autoComplete="off"
              />
            </FormField>
          </div>
          <div className="w-44">
            <FormField label="Dialect">
              <NativeSelect
                value={dialect}
                onChange={(e) => {
                  const next = e.target.value as Dialect;
                  setExpr(convert(expr, dialect, next));
                  setDialect(next);
                }}
              >
                <option value="unix">Unix (5 fields)</option>
                <option value="spring">Spring (6 fields)</option>
              </NativeSelect>
            </FormField>
          </div>
          <div className="w-60">
            <FormField label="Time zone">
              <TimezoneCombobox value={zone} onChange={setZone} />
            </FormField>
          </div>
        </div>
        {words ? <p className="text-base font-medium">{words}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {problem === undefined ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-text">
              <CircleCheck className="size-3.5 text-success" aria-hidden="true" />
              Works in Runvey schedules
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-text">
              <CircleAlert className="size-3.5" aria-hidden="true" />
              {`Not for Runvey schedules: ${problem}`}
            </span>
          )}
          <Button size="sm" disabled={problem !== undefined} onClick={sendPick}>
            Use in schedule
          </Button>
          <CopyButton text={expr.trim()} />
        </div>
      </div>

      <CronBuilder expr={expr} dialect={dialect} onChange={setExpr} />

      <section aria-labelledby="cron-next-runs" className="grid gap-2">
        <h3 id="cron-next-runs" className="text-sm font-medium">
          Next runs
        </h3>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-text">
            No runs to show. Fix the expression to see them.
          </p>
        ) : (
          <>
            <ul className="grid divide-y divide-border rounded-md border border-border">
              {runs.map((r) => (
                <li
                  key={r.at.toISOString()}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-1.5 text-sm"
                >
                  <span>{r.local}</span>
                  <span className="font-mono text-xs text-muted-text">{r.utc}</span>
                  {r.dst ? (
                    <span className="w-full text-xs text-warning">{DST_NOTE[r.dst]}</span>
                  ) : null}
                </li>
              ))}
            </ul>
            {note ? <p className="text-xs text-muted-text">{note}</p> : null}
            <div>
              <Button variant="outline" size="sm" onClick={() => setCount((c) => c + 10)}>
                Show 10 more
              </Button>
            </div>
          </>
        )}
      </section>
      <LocalNote />
    </div>
  );
}
