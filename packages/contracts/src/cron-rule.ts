// What makes a schedule's cron expression acceptable, shared by the server (schedules) and the
// web app (Cron Studio's "Works in Runvey schedules" badge), so both give the same answer.
//  - five fields (minute hour day-of-month month day-of-week) or an @daily-style nickname, never
//    the six- or seven-field forms with seconds or years, so nothing runs more often than once a
//    minute;
//  - evaluated in a named IANA time zone.
// The parser is passed in (croner on both sides), so this package needs no cron library.

export type CronParser = (expr: string, timezone: string) => { nextRun(): Date | null };

export const CRON_NICKNAMES: ReadonlySet<string> = new Set([
  '@yearly',
  '@annually',
  '@monthly',
  '@weekly',
  '@daily',
  '@midnight',
  '@hourly',
]);
export const CRON_MAX_LENGTH = 120;
export const CRON_MAX_ZONE_LENGTH = 64;

// A readable reason the schedule can't be used, or undefined when it's fine.
export function cronRuleProblem(
  expr: unknown,
  timezone: unknown,
  parse: CronParser,
  isValidZone: (zone: string) => boolean,
): string | undefined {
  if (typeof expr !== 'string' || !expr.trim()) return 'A cron expression is required.';
  if (typeof timezone !== 'string' || !isValidZone(timezone)) {
    return `"${String(timezone).slice(0, CRON_MAX_ZONE_LENGTH)}" is not a known time zone. Use a name such as Europe/London or UTC.`;
  }
  const text = expr.trim();
  if (text.length > CRON_MAX_LENGTH)
    return `The cron expression is too long (at most ${CRON_MAX_LENGTH} characters).`;
  if (text.startsWith('@')) {
    if (!CRON_NICKNAMES.has(text.toLowerCase())) {
      return `"${text.slice(0, 20)}" is not a known shortcut. Use @hourly, @daily, @weekly, @monthly or @yearly.`;
    }
  } else {
    const fields = text.split(/\s+/);
    if (fields.length !== 5) {
      return fields.length > 5
        ? 'Use 5 fields: minute, hour, day of month, month, day of week. Seconds and years are not supported, so the shortest interval is one minute.'
        : 'Use 5 fields: minute, hour, day of month, month, day of week (for example "30 2 * * 1-5").';
    }
  }
  try {
    // "?" (no specific value) means "*": a parser would treat it as a restricted field and apply
    // cron's either-or day rule, so "0 9 ? * MON" would fire every day.
    if (!parse(text.replace(/\?/g, '*'), timezone).nextRun())
      return 'This never runs (for example, 31 February).';
  } catch (err) {
    const detail =
      err instanceof Error ? err.message.replace(/^CronPattern: /i, '').slice(0, 160) : 'invalid';
    return `Not a valid cron expression: ${detail}`;
  }
  return undefined;
}
