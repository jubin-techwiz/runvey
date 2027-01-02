import { useEffect, useState } from 'react';
import { Input } from '@/ui/input.tsx';
import { Segmented } from '../parts.tsx';
import {
  type BuilderField,
  builderText,
  type Dialect,
  FIELDS,
  type FieldSpec,
  parseBuilder,
  splitFields,
} from './cron-lib.ts';

type Mode = Exclude<BuilderField['mode'], 'custom'>;
const MODES = ['every', 'step', 'specific', 'range'] as const;
const MODE_LABELS: Record<Mode, string> = {
  every: 'Every',
  step: 'Every N',
  specific: 'Specific',
  range: 'Range',
};
const UNITS: Record<FieldSpec['key'], string> = {
  second: 'seconds',
  minute: 'minutes',
  hour: 'hours',
  dom: 'days',
  month: 'months',
  dow: 'days of the week',
};

// What a mode starts with when it's picked.
function start(mode: Mode, spec: FieldSpec): BuilderField {
  switch (mode) {
    case 'every':
      return { mode };
    case 'step':
      return { mode, step: spec.key === 'minute' || spec.key === 'second' ? 15 : 2 };
    case 'specific':
      return { mode, values: [spec.key === 'hour' ? 9 : spec.min] };
    case 'range':
      return spec.key === 'dow'
        ? { mode, from: 1, to: 5 }
        : spec.key === 'hour'
          ? { mode, from: 9, to: 17 }
          : { mode, from: spec.min, to: spec.max };
  }
}

function FieldPanel({
  spec,
  text,
  onChange,
}: {
  spec: FieldSpec;
  text: string;
  onChange: (text: string) => void;
}) {
  const parsed = parseBuilder(text, spec);
  // The mode stays while a value is half typed ("0," reads as Custom until it's finished).
  const [mode, setMode] = useState<Mode | null>(parsed.mode === 'custom' ? null : parsed.mode);
  useEffect(() => {
    if (parsed.mode !== 'custom') setMode(parsed.mode);
  }, [parsed.mode]);
  const custom = parsed.mode === 'custom' && mode === null;
  const range = parsed.mode === 'range' ? parsed : start('range', spec);
  if (range.mode !== 'range') return null;
  const num = (v: string) => (v.trim() === '' ? '' : String(Number(v)));

  return (
    <fieldset className="grid content-start gap-2 rounded-md border border-border p-3">
      <legend className="px-1 text-xs font-semibold text-muted-text">{spec.label}</legend>
      <Segmented
        legend={`${spec.label}: how`}
        value={(mode ?? 'none') as Mode}
        options={MODES}
        labels={MODE_LABELS}
        onChange={(m) => {
          setMode(m);
          onChange(builderText(start(m, spec)));
        }}
      />
      {custom ? (
        <p className="text-xs text-muted-text">
          Custom: <code className="font-mono text-text">{text}</code>
        </p>
      ) : null}
      {mode === 'step' ? (
        <Input
          type="number"
          min={1}
          max={spec.max}
          aria-label={`Every how many ${UNITS[spec.key]}`}
          value={parsed.mode === 'step' ? parsed.step : ''}
          onChange={(e) => onChange(`*/${num(e.target.value)}`)}
          className="h-8 w-24"
        />
      ) : null}
      {mode === 'specific' ? (
        <Input
          aria-label={`${spec.label} values`}
          value={text}
          onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))}
          className="h-8 font-mono"
          placeholder="0,30"
        />
      ) : null}
      {mode === 'range' ? (
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={spec.min}
            max={spec.max}
            aria-label={`${spec.label} from`}
            value={range.from}
            onChange={(e) => onChange(`${num(e.target.value)}-${range.to}`)}
            className="h-8 w-20"
          />
          <span className="text-xs text-muted-text">to</span>
          <Input
            type="number"
            min={spec.min}
            max={spec.max}
            aria-label={`${spec.label} to`}
            value={range.to}
            onChange={(e) => onChange(`${range.from}-${num(e.target.value)}`)}
            className="h-8 w-20"
          />
        </div>
      ) : null}
    </fieldset>
  );
}

// One panel per field, following the expression both ways.
export function CronBuilder({
  expr,
  dialect,
  onChange,
}: {
  expr: string;
  dialect: Dialect;
  onChange: (expr: string) => void;
}) {
  const fields = splitFields(expr, dialect);
  const specs = FIELDS[dialect];
  return (
    <section aria-label="Builder" className="grid gap-2">
      <h3 className="text-sm font-medium">Builder</h3>
      {fields ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {specs.map((spec, i) => (
            <FieldPanel
              key={spec.key}
              spec={spec}
              text={fields[i] ?? ''}
              onChange={(text) => onChange(fields.map((f, j) => (j === i ? text : f)).join(' '))}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-text">
          {`The builder shows ${specs.length} fields. Shortcuts such as @daily, and expressions with another number of fields, can only be edited as text.`}
        </p>
      )}
    </section>
  );
}
