import type { HomeSummary } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { toRunSummary } from '../execution/run-service.ts';
import { LibraryRepository } from '../repositories/library-repository.ts';
import { PreferenceRepository } from '../repositories/preference-repository.ts';
import { type DayTotals, RunRepository } from '../repositories/run-repository.ts';
import { ScheduleRepository } from '../repositories/schedule-repository.ts';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 14;
const LIST = 10;
const SLOWEST = 5;
const SCHEDULES = 5;

type Totals = HomeSummary['totals'];

// The local calendar day of an instant; tz is minutes east of UTC.
export const localDay = (ms: number, tz: number) =>
  new Date(ms + tz * 60_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
// The instant a local day starts.
const startOf = (day: string, tz: number) => new Date(Date.parse(`${day}T00:00:00Z`) - tz * 60_000);

function totalsOf(days: DayTotals[]): Totals {
  const runs = days.reduce((n, d) => n + d.runs, 0);
  const passed = days.reduce((n, d) => n + d.passed, 0);
  const failed = days.reduce((n, d) => n + d.failed, 0);
  const totalMs = days.reduce((n, d) => n + d.totalMs, 0);
  return {
    runs,
    passed,
    failed,
    passPercent: runs > 0 ? Math.round((passed / runs) * 100) : null,
    avgDurationMs: runs > 0 ? Math.round(totalMs / runs) : null,
  };
}

const ID_SEGMENT =
  /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\{\{[^{}]*\}\})$/i;

// A URL's path with every segment that's digits, a UUID or a {{variable}} shown as {id}, so
// /pets/3 and /pets/9 are one endpoint.
export const endpointPathOf = (url: string) => {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').split(/[?#]/)[0] || '/';
  return path
    .split('/')
    .map((seg) => (ID_SEGMENT.test(decodeSegment(seg)) ? '{id}' : seg))
    .join('/');
};
const decodeSegment = (seg: string) => {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
};

// Home: what failed since your last visit, and the workspace's last 14 days.
export class HomeService {
  private readonly runs: RunRepository;
  private readonly preferences: PreferenceRepository;
  private readonly library: LibraryRepository;
  private readonly schedules: ScheduleRepository;

  constructor(db: Db) {
    this.runs = new RunRepository(db);
    this.preferences = new PreferenceRepository(db);
    this.library = new LibraryRepository(db);
    this.schedules = new ScheduleRepository(db);
  }

  async summary(userId: string, tz: number, now = Date.now()): Promise<HomeSummary> {
    const today = localDay(now, tz);
    const first = addDays(today, -(WINDOW_DAYS - 1));
    const previousFirst = addDays(first, -WINDOW_DAYS);
    const since = (await this.preferences.homeSeenAt(userId)) ?? new Date(now - DAY_MS);

    const days = await this.runs.dailyTotals(startOf(previousFirst, tz), tz);
    const current = days.filter((d) => d.day >= first && d.day <= today);
    // History is capped: when the oldest kept run is inside the previous 14 days, older ones may
    // have been pruned, and a comparison would show a change that never happened.
    const oldest = await this.runs.oldestFinishedAt();
    const previous =
      oldest && localDay(oldest.getTime(), tz) <= previousFirst
        ? totalsOf(days.filter((d) => d.day >= previousFirst && d.day < first))
        : null;

    const byDay = new Map(current.map((d) => [d.day, d]));
    const trend = Array.from({ length: WINDOW_DAYS }, (_, i) => {
      const date = addDays(first, i);
      const d = byDay.get(date);
      return { date, passed: d?.passed ?? 0, failed: d?.failed ?? 0 };
    });

    const slowest = new Map<string, { method: string; path: string; maxMs: number }>();
    // Steps made from an endpoint group under its METHOD path; others by their URL's shape.
    for (const s of await this.runs.slowestSteps(startOf(first, tz), 500)) {
      const path = s.endpointPath ?? endpointPathOf(s.url);
      const key = `${s.method} ${path}`;
      if ((slowest.get(key)?.maxMs ?? -1) < s.maxMs)
        slowest.set(key, { method: s.method, path, maxMs: s.maxMs });
    }

    const [failures, recent, checklist, schedules] = await Promise.all([
      this.runs.failuresSince(since, LIST),
      this.runs.page({ page: 1, pageSize: LIST, sort: 'when', order: 'desc' }),
      this.library.checklist(),
      this.schedules.health(SCHEDULES),
    ]);
    return {
      since: since.toISOString(),
      newFailures: failures.map(toRunSummary),
      totals: totalsOf(current),
      previous,
      trend,
      recent: recent.rows.map(toRunSummary),
      slowestEndpoints: [...slowest.values()].sort((a, b) => b.maxMs - a.maxMs).slice(0, SLOWEST),
      checklist,
      schedules: schedules.map((r) => ({
        id: r.id,
        name: r.name,
        enabled: r.enabled,
        nextRunAt: r.nextRunAt?.toISOString() ?? null,
        lastStatus: r.lastRunStatus,
        consecutiveFailures: r.consecutiveFailures,
      })),
    };
  }

  markSeen(userId: string): Promise<void> {
    return this.preferences.markHomeSeen(userId);
  }
}
