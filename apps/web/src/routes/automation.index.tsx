import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { schedulesQuery } from '@/api/queries.ts';
import {
  AUTOMATION_TABS,
  AutomationPage,
  type AutomationTab,
} from '@/automation/AutomationPage.tsx';

type AutomationSearch = { tab?: Exclude<AutomationTab, 'schedules'> };

export const Route = createFileRoute('/automation/')({
  validateSearch: (search: Record<string, unknown>): AutomationSearch =>
    AUTOMATION_TABS.includes(search.tab as never) && search.tab !== 'schedules'
      ? { tab: search.tab as Exclude<AutomationTab, 'schedules'> }
      : {},
  loader: ({ context }) => context.queryClient.prefetchQuery(schedulesQuery(getCurrentWorkspace())),
  component: AutomationRoute,
});

function AutomationRoute() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <AutomationPage
      tab={tab ?? 'schedules'}
      onTab={(next) =>
        void navigate({ search: next === 'schedules' ? {} : { tab: next }, replace: true })
      }
    />
  );
}
