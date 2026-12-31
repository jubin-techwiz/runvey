import type { Schedule } from '@runvey/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCurrentWorkspace } from '@/api/queries.ts';
import { NoPermission } from '@/components/NoPermission.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { ScheduleForm } from './ScheduleForm.tsx';

// The schedule form as a page: Automation / Schedules / <this one>.
export function ScheduleFormPage({ schedule }: { schedule?: Schedule }) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  if (workspace?.role === 'viewer') return <NoPermission />;
  const title = schedule ? `Edit ${schedule.name}` : 'New schedule';
  return (
    <>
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
            {schedule ? schedule.name : 'New schedule'}
          </li>
        </ol>
      </nav>
      <PageHeader title={title} />
      <ScheduleForm
        {...(schedule ? { schedule } : {})}
        onSaved={() => void navigate({ to: '/automation' })}
      />
    </>
  );
}
