import type { Schedule } from '@runvey/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCurrentWorkspace } from '@/api/queries.ts';
import { NoPermission } from '@/components/NoPermission.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { ScheduleForm } from './ScheduleForm.tsx';

// Automation / Schedules / <current>.
export function Breadcrumb({ current }: { current: string }) {
  return (
    <nav aria-label="Breadcrumb" className="px-6 pt-4 text-xs text-muted-text">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <Link to="/automation" className="hover:text-text hover:underline">
            Automation
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li>
          <Link to="/automation" className="hover:text-text hover:underline">
            Schedules
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li aria-current="page" className="text-text">
          {current}
        </li>
      </ol>
    </nav>
  );
}

// The schedule form as a page. A new schedule returns to the list; an edit to the schedule.
export function ScheduleFormPage({ schedule }: { schedule?: Schedule }) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  if (workspace?.role === 'viewer') return <NoPermission />;
  return (
    <>
      <Breadcrumb current={schedule ? schedule.name : 'New schedule'} />
      <PageHeader title={schedule ? `Edit ${schedule.name}` : 'New schedule'} />
      <ScheduleForm
        {...(schedule ? { schedule } : {})}
        onSaved={(saved) =>
          void (schedule
            ? navigate({
                to: '/automation/schedules/$scheduleId',
                params: { scheduleId: saved.id },
                search: {},
              })
            : navigate({ to: '/automation' }))
        }
      />
    </>
  );
}
