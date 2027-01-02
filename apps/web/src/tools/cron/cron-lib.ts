// Cron Studio's library: checking, explaining and previewing cron expressions in the browser.
// Unix cron has 5 fields (minute hour day-of-month month day-of-week); Spring puts seconds first
// (6 fields). Runvey schedules take the Unix form only, judged by the rule the server uses.

import { CRON_MAX_ZONE_LENGTH, CRON_NICKNAMES, cronRuleProblem } from '@runvey/contracts';
import { Cron } from 'croner';
import cronstrue from 'cronstrue';

export type Dialect = 'unix' | 'spring';
export const DIALECTS = ['unix', 'spring'] as const;

export type FieldSpec = {
  key: 'second' | 'minute' | 'hour' | 'dom' | 'month' | 'dow';
  label: string;
  min: number;
  max: number;
  names?: readonly string[];
};

const MONTH_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const SECOND: FieldSpec = { key: 'second', label: 'Second', min: 0, max: 59 };
const UNIX_FIELDS: FieldSpec[] = [
  { key: 'minute', label: 'Minute', min: 0, max: 59 },
  { key: 'hour', label: 'Hour', min: 0, max: 23 },
  { key: 'dom', label: 'Day of month', min: 1, max: 31 },
  { key: 'month', label: 'Month', min: 1, max: 12, names: MONTH_NAMES },
  { key: 'dow', label: 'Day of week', min: 0, max: 7, names: DAY_NAMES },
];
export const FIELDS: Record<Dialect, readonly FieldSpec[]> = {
  unix: UNIX_FIELDS,
  spring: [SECOND, ...UNIX_FIELDS],
};

// @daily and friends, as the fields they stand for.
const NICKNAME_FIELDS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

export function isValidZone(zone: string): boolean {
  if (!zone || zone.length > CRON_MAX_ZONE_LENGTH) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// "?" (no specific value) means "*", as on the server.
const build = (expr: string, timezone?: string) =>
  new Cron(expr.trim().replace(/\?/g, '*'), timezone ? { timezone } : {});

// The fields of an expression in its dialect, nicknames expanded; null for a nickname we don't know.
function fieldsOf(expr: string, dialect: Dialect): string[] | null {
  const text = expr.trim();
  if (text.startsWith('@')) {
    const f = NICKNAME_FIELDS[text.toLowerCase()];
    if (!f) return null;
    return dialect === 'spring' ? ['0', ...f.split(' ')] : f.split(' ');
  }
  return text.split(/\s+/);
}

const NUMBER = /^\d+$/;

// A definite problem with one field's numbers, or undefined. Syntax it doesn't know (L, #, W) is
// left to the parser.
function fieldProblem(text: string, spec: FieldSpec): string | undefined {
  for (const item of text.split(',')) {
    const [base = '', step] = item.split('/');
    if (step !== undefined && NUMBER.test(step) && Number(step) === 0)
      return `${spec.label}: a step of 0 never moves on. Use 1 or more.`;
    for (const part of base.split('-')) {
      if (!NUMBER.test(part)) continue;
      const n = Number(part);
      if (n < spec.min || n > spec.max)
        return `${spec.label}: ${n} is out of range ${spec.min}–${spec.max}.`;
    }
  }
  return undefined;
}

export type Validation = { ok: true } | { ok: false; field: string; message: string };
const whole = (message: string): Validation => ({ ok: false, field: 'Expression', message });

export function validate(expr: string, dialect: Dialect): Validation {
  const text = expr.trim();
  if (!text) return whole('Enter a cron expression.');
  if (text.startsWith('@') && !CRON_NICKNAMES.has(text.toLowerCase()))
    return whole(
      `"${text.slice(0, 20)}" is not a known shortcut. Use @hourly, @daily, @weekly, @monthly or @yearly.`,
    );
  const fields = fieldsOf(text, dialect) ?? [];
  const specs = FIELDS[dialect];
  if (fields.length === 7)
    return whole(
      'Cron with 7 fields (seconds and a year, as in Quartz) isn’t supported here. Drop the year and choose Spring, and write days as day names such as MON-FRI: Quartz numbers the days from 1 = Sunday, so numbers would shift by one.',
    );
  if (fields.length !== specs.length)
    return whole(
      dialect === 'unix'
        ? `Unix cron has 5 fields, and this has ${fields.length}.${fields.length === 6 ? ' If the first is seconds, choose Spring.' : ''}`
        : `Spring cron has 6 fields, starting with seconds, and this has ${fields.length}.${fields.length === 5 ? ' Add seconds, or choose Unix.' : ''}`,
    );
  for (const [i, spec] of specs.entries()) {
    const problem = fieldProblem(fields[i] ?? '', spec);
    if (problem) return { ok: false, field: spec.label, message: problem };
  }
  try {
    if (!build(fields.join(' ')).nextRun())
      return whole('This never runs (for example, 31 February).');
  } catch (err) {
    const detail = err instanceof Error ? err.message.replace(/^CronPattern: /i, '') : '';
    const named = specs.find((s) =>
      detail.toLowerCase().includes(`for ${s.key === 'dom' ? 'day' : s.key}`),
    );
    return {
      ok: false,
      field: named?.label ?? 'Expression',
      message: `Not a valid cron expression: ${detail.slice(0, 160)}`,
    };
  }
  return { ok: true };
}

const isRestricted = (f: string | undefined) => f !== undefined && f !== '*' && f !== '?';

export function explain(expr: string, dialect: Dialect): string {
  if (!validate(expr, dialect).ok) return '';
  const fields = fieldsOf(expr, dialect) ?? [];
  const offset = dialect === 'spring' ? 1 : 0;
  let words: string;
  try {
    words = cronstrue.toString(expr.trim().startsWith('@') ? expr.trim() : fields.join(' '), {
      use24HourTimeFormat: true,
    });
  } catch {
    return '';
  }
  if (isRestricted(fields[2 + offset]) && isRestricted(fields[4 + offset]))
    words +=
      '. It runs when either the day of the month or the day of the week matches, not only when both do.';
  return words;
}

// The numbers a field allows, or null when it uses syntax this doesn't expand (names, L, #, W).
function expand(text: string, spec: FieldSpec): Set<number> | null {
  const out = new Set<number>();
  for (const item of text.split(',')) {
    const m = /^(\*|\?|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(item);
    if (!m) return null;
    const [, a = '', b, s] = m;
    const from = a === '*' || a === '?' ? spec.min : Number(a);
    const to =
      b !== undefined ? Number(b) : a === '*' || a === '?' || s !== undefined ? spec.max : from;
    const step = s !== undefined ? Number(s) : 1;
    if (step < 1) return null;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out;
}

export type Run = {
  at: Date;
  local: string;
  utc: string;
  offset: string;
  dst: 'gap' | 'overlap' | null;
};

type Wall = {
  weekday: string;
  day: string;
  month: string;
  year: string;
  hour: number;
  minute: number;
  second: number;
  zoneName: string;
};

function wall(at: Date, zone: string): Wall {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(at);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    weekday: get('weekday'),
    day: get('day'),
    month: get('month'),
    year: get('year'),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
    zoneName: zoneAbbreviation(at, zone, get('timeZoneName')),
  };
}

// EDT, BST: en-US knows American abbreviations, en-GB British ones; otherwise "GMT+1"-style.
function zoneAbbreviation(at: Date, zone: string, british: string): string {
  const american =
    new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? british;
  return /^GMT[+-]/.test(american) ? british : american;
}

// Minutes east of UTC.
function offsetMinutes(at: Date, zone: string): number {
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

const two = (n: number) => String(n).padStart(2, '0');
const formatOffset = (min: number) =>
  `${min < 0 ? '-' : '+'}${two(Math.floor(Math.abs(min) / 60))}:${two(Math.abs(min) % 60)}`;
const sameWall = (a: Wall, b: Wall) =>
  a.day === b.day && a.hour === b.hour && a.minute === b.minute && a.second === b.second;

export function nextRuns(
  expr: string,
  dialect: Dialect,
  zone: string,
  from: Date,
  count: number,
): Run[] {
  if (!validate(expr, dialect).ok || !isValidZone(zone)) return [];
  const fields = fieldsOf(expr, dialect) ?? [];
  const specs = FIELDS[dialect];
  const allowed = (key: FieldSpec['key']) => {
    const i = specs.findIndex((s) => s.key === key);
    const spec = specs[i];
    return spec ? expand(fields[i] ?? '', spec) : null;
  };
  const hours = allowed('hour');
  const minutes = allowed('minute');
  const withSeconds = dialect === 'spring';
  let dates: Date[];
  try {
    dates = build(fields.join(' '), zone).nextRuns(count, from);
  } catch {
    return [];
  }
  return dates.map((at) => {
    const w = wall(at, zone);
    const offset = offsetMinutes(at, zone);
    // Clocks went forward past the time asked for, so the run moved: a gap.
    const moved = (hours && !hours.has(w.hour)) || (minutes && !minutes.has(w.minute));
    // Clocks go back, so this wall time comes round twice; it runs only the first time.
    const shift = Math.abs(
      offsetMinutes(new Date(at.getTime() + 3 * 3600_000), zone) -
        offsetMinutes(new Date(at.getTime() - 3 * 3600_000), zone),
    );
    const twice =
      shift > 0 &&
      [-shift, shift].some((d) => sameWall(wall(new Date(at.getTime() + d * 60_000), zone), w));
    const time = `${two(w.hour)}:${two(w.minute)}${withSeconds ? `:${two(w.second)}` : ''}`;
    const iso = at.toISOString();
    return {
      at,
      local: `${w.weekday} ${w.day} ${w.month} ${w.year}, ${time} ${w.zoneName}`,
      utc: `${iso.slice(0, 10)} ${iso.slice(11, withSeconds ? 19 : 16)} UTC`,
      offset: formatOffset(offset),
      dst: moved ? 'gap' : twice ? 'overlap' : null,
    };
  });
}

// The "Works in Runvey schedules" badge: the server's rule, with croner.
export function scheduleProblem(expr: string, zone: string): string | undefined {
  return cronRuleProblem(expr, zone, (e, tz) => build(e, tz), isValidZone);
}

// Cron Studio keeps its state in the address's hash only: #e=…&tz=…&d=….
export type HashState = { expr?: string; zone?: string; dialect?: Dialect };

export function toHash(s: { expr: string; zone: string; dialect: Dialect }): string {
  return new URLSearchParams({ e: s.expr, tz: s.zone, d: s.dialect }).toString();
}

export function fromHash(hash: string): HashState {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const e = p.get('e');
  const tz = p.get('tz');
  const d = p.get('d');
  return {
    ...(e !== null ? { expr: e.slice(0, 200) } : {}),
    ...(tz ? { zone: tz.slice(0, CRON_MAX_ZONE_LENGTH) } : {}),
    ...(d === 'unix' || d === 'spring' ? { dialect: d } : {}),
  };
}

// The builder: one field at a time, as Every / Every N / Specific / Range, or Custom when the
// field says something the builder can't show.
export type BuilderField =
  | { mode: 'every' }
  | { mode: 'step'; step: number }
  | { mode: 'specific'; values: number[] }
  | { mode: 'range'; from: number; to: number }
  | { mode: 'custom'; text: string };

const inSpec = (n: number, spec: FieldSpec) => n >= spec.min && n <= spec.max;

export function parseBuilder(text: string, spec: FieldSpec): BuilderField {
  const t = text.trim();
  if (t === '*') return { mode: 'every' };
  let m = /^\*\/(\d+)$/.exec(t);
  if (m && Number(m[1]) >= 1) return { mode: 'step', step: Number(m[1]) };
  m = /^(\d+)-(\d+)$/.exec(t);
  if (m && inSpec(Number(m[1]), spec) && inSpec(Number(m[2]), spec) && Number(m[1]) <= Number(m[2]))
    return { mode: 'range', from: Number(m[1]), to: Number(m[2]) };
  if (/^\d+(,\d+)*$/.test(t)) {
    const values = t.split(',').map(Number);
    if (values.every((v) => inSpec(v, spec))) return { mode: 'specific', values };
  }
  return { mode: 'custom', text: t };
}

export function builderText(f: BuilderField): string {
  switch (f.mode) {
    case 'every':
      return '*';
    case 'step':
      return `*/${f.step}`;
    case 'specific':
      return f.values.join(',');
    case 'range':
      return `${f.from}-${f.to}`;
    case 'custom':
      return f.text;
  }
}

// The expression's fields for the builder, or null when it isn't a plain field list.
export function splitFields(expr: string, dialect: Dialect): string[] | null {
  const text = expr.trim();
  if (text.startsWith('@')) return null;
  const fields = text.split(/\s+/);
  return fields.length === FIELDS[dialect].length ? fields : null;
}
