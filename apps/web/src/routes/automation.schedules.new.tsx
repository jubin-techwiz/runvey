import { createFileRoute } from '@tanstack/react-router';
import { ScheduleFormPage } from '@/automation/schedules/SchedulePage.tsx';

export const Route = createFileRoute('/automation/schedules/new')({ component: NewSchedule });

function NewSchedule() {
  return <ScheduleFormPage />;
}
