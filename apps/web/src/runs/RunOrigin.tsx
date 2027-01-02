import type { RunSummary } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';

// What started a run: Scheduled · <schedule> (a link while it has one), CI · <token>, or Manual.
export function RunOrigin({ run }: { run: Pick<RunSummary, 'trigger'> }) {
  const { type, refId, name } = run.trigger;
  if (type === 'schedule') {
    const label = `Scheduled · ${name ?? 'a deleted schedule'}`;
    return refId ? (
      <Link
        to="/automation/schedules/$scheduleId"
        params={{ scheduleId: refId }}
        className="hover:underline"
      >
        {label}
      </Link>
    ) : (
      <span>{label}</span>
    );
  }
  if (type === 'ci') return <span>{`CI · ${name ?? 'a revoked token'}`}</span>;
  return <span>Manual</span>;
}
