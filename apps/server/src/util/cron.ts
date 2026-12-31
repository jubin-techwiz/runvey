import { Cron } from 'croner';

// What makes a schedule acceptable, in one place:
//  - five fields (minute hour day-of-month month day-of-week) or an @daily-style nickname, never the
//    six- or seven-field forms with seconds or years, so nothing runs more often than once a minute;
//  - evaluated in a named IANA time zone, so 09:00 in London stays 09:00 across daylight saving.
// croner only evaluates expressions here. It never arms a timer: the scheduler decides when to run.

const NICKNAMES = new Set([
  '@yearly',
  '@annually',
  '@monthly',
  '@weekly',
  '@daily',
  '@midnight',
  '@hourly',
]);
const MAX_LENGTH = 120;
const MAX_ZONE_LENGTH = 64;

export function isValidTimezone(zone: string): boolean {
  if (!zone || zone.length > MAX_ZONE_LENGTH) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// "?" (no specific value) means "*". croner would treat it as a restricted field and apply cron's
// either-or day rule, so "0 9 ? * MON" would fire every day.
const build = (expr: string, timezone: string) =>
  new Cron(expr.trim().replace(/\?/g, '*'), { timezone });

// A readable reason the schedule can't be used, or undefined when it's fine.
export function cronProblem(expr: unknown, timezone: unknown): string | undefined {
  if (typeof expr !== 'string' || !expr.trim()) return 'A cron expression is required.';
  if (typeof timezone !== 'string' || !isValidTimezone(timezone)) {
    return `"${String(timezone).slice(0, MAX_ZONE_LENGTH)}" is not a known time zone. Use a name such as Europe/London or UTC.`;
  }
  const text = expr.trim();
  if (text.length > MAX_LENGTH)
    return `The cron expression is too long (at most ${MAX_LENGTH} characters).`;
  if (text.startsWith('@')) {
    if (!NICKNAMES.has(text.toLowerCase())) {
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
    if (!build(text, timezone).nextRun()) return 'This never runs (for example, 31 February).';
  } catch (err) {
    const detail =
      err instanceof Error ? err.message.replace(/^CronPattern: /i, '').slice(0, 160) : 'invalid';
    return `Not a valid cron expression: ${detail}`;
  }
  return undefined;
}

// The first run strictly after `after`. Only call it with an expression cronProblem accepted.
export function nextRunAfter(expr: string, timezone: string, after: Date): Date | null {
  return build(expr, timezone).nextRun(after);
}

export function nextRunsAfter(expr: string, timezone: string, after: Date, count: number): Date[] {
  return build(expr, timezone).nextRuns(count, after);
}
