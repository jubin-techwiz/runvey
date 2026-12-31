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

// A timetable as people say it: the preset's words, else the expression itself.
export function whenWords(cron: string): string {
  const c = normal(cron);
  return PRESETS.find((p) => p.cron === c)?.label ?? c;
}
