// The common timetables, offered before a raw cron expression.
export const PRESETS = [
  { id: 'hourly', label: 'Every hour', cron: '0 * * * *' },
  { id: 'daily-9', label: 'Every day at 09:00', cron: '0 9 * * *' },
  { id: 'weekdays-9', label: 'Weekdays at 09:00', cron: '0 9 * * 1-5' },
  { id: 'mondays-9', label: 'Every Monday at 09:00', cron: '0 9 * * 1' },
] as const satisfies ReadonlyArray<{ id: string; label: string; cron: string }>;

export type PresetId = (typeof PRESETS)[number]['id'];

const normal = (cron: string) => cron.trim().split(/\s+/).join(' ');

// The preset an expression is, or 'custom'.
export function presetOf(cron: string): PresetId | 'custom' {
  const c = normal(cron);
  return PRESETS.find((p) => p.cron === c)?.id ?? 'custom';
}

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const inRange = (text: string, max: number) => /^\d{1,2}$/.test(text) && Number(text) <= max;
const two = (text: string) => text.padStart(2, '0');

// A timetable as people say it: a preset's words, a plain daily, weekday or weekly time, or
// else the expression itself.
export function whenWords(cron: string): string {
  const c = normal(cron);
  const preset = PRESETS.find((p) => p.cron === c);
  if (preset) return preset.label;
  const [minute = '', hour = '', dom, month, dow = ''] = c.split(' ');
  if (c.split(' ').length !== 5 || dom !== '*' || month !== '*' || !inRange(minute, 59)) return c;
  if (hour === '*') return dow === '*' ? `Every hour at :${two(minute)}` : c;
  if (!inRange(hour, 23)) return c;
  const at = `${two(hour)}:${two(minute)}`;
  if (dow === '*') return `Every day at ${at}`;
  if (dow === '1-5') return `Weekdays at ${at}`;
  if (/^[0-7]$/.test(dow)) return `Every ${DAYS[Number(dow)]} at ${at}`;
  return c;
}
