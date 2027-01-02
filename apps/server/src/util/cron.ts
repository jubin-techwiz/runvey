import { CRON_MAX_ZONE_LENGTH, cronRuleProblem } from '@runvey/contracts';
import { Cron } from 'croner';

// What makes a schedule acceptable lives in @runvey/contracts (cron-rule.ts), shared with Cron
// Studio; this file gives it croner and the time-zone check.
// croner only evaluates expressions here. It never arms a timer: the scheduler decides when to run.

export function isValidTimezone(zone: string): boolean {
  if (!zone || zone.length > CRON_MAX_ZONE_LENGTH) return false;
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

// A readable reason the schedule can't be used, or undefined when it's fine (the shared rule).
export function cronProblem(expr: unknown, timezone: unknown): string | undefined {
  return cronRuleProblem(expr, timezone, build, isValidTimezone);
}

export function nextRunAfter(expr: string, timezone: string, after: Date): Date | null {
  return build(expr, timezone).nextRun(after);
}

export function nextRunsAfter(expr: string, timezone: string, after: Date, count: number): Date[] {
  return build(expr, timezone).nextRuns(count, after);
}
