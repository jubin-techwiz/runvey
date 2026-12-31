import type { RunStatus } from '@runvey/contracts';

// Which of one origin's runs (a schedule's, or a workspace's CI runs) to delete. Pure, so the rules
// are tested without a clock or a database. In this order:
//  1. the newest keepRuns runs stay;
//  2. older failed runs stay while they are newer than keepFailedDays, at most keepRuns of them,
//     so a schedule that fails every minute can't grow for a month;
//  3. of what is left, only as much as fits the budget stays (the newest run always does). A suite
//     run holds its member runs too, and every origin shares one run history with manual runs:
//     without this, 50 runs of a 20-member suite would push every manual run out.
// A queued or running run is never dropped.

const DAY_MS = 86_400_000;
const FAILED = new Set<RunStatus>(['failed', 'error']);
const ACTIVE = new Set<RunStatus>(['queued', 'running']);

export type RetentionCandidate = {
  id: string;
  status: RunStatus;
  createdAt: Date;
  finishedAt: Date | null;
  // The run plus its member runs.
  size: number;
};
export type RetentionRules = { keepRuns: number; keepFailedDays: number; budget: number };

// One origin may hold a quarter of RUNVEY_RUN_HISTORY_LIMIT runs, members included.
export const retentionBudget = (historyLimit: number): number =>
  Math.max(25, Math.floor(historyLimit / 4));

export function selectRunsToDrop(
  runs: RetentionCandidate[],
  rules: RetentionRules,
  now: Date,
): string[] {
  const newestFirst = [...runs].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
  );
  const failedSince = now.getTime() - rules.keepFailedDays * DAY_MS;
  const wanted: RetentionCandidate[] = [];
  let oldFailures = 0;
  newestFirst.forEach((run, i) => {
    if (ACTIVE.has(run.status) || i < rules.keepRuns) wanted.push(run);
    else if (
      FAILED.has(run.status) &&
      (run.finishedAt ?? run.createdAt).getTime() >= failedSince &&
      oldFailures < rules.keepRuns
    ) {
      oldFailures += 1;
      wanted.push(run);
    }
  });
  const kept = new Set<string>();
  let used = 0;
  let full = false;
  for (const run of wanted) {
    if (ACTIVE.has(run.status)) {
      kept.add(run.id);
      continue;
    }
    // Everything older than the first run that doesn't fit goes too.
    if (kept.size > 0 && (full || used + run.size > rules.budget)) {
      full = true;
      continue;
    }
    used += run.size;
    kept.add(run.id);
  }
  return newestFirst.filter((r) => !kept.has(r.id)).map((r) => r.id);
}
