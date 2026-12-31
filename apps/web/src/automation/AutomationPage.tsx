import { Link } from '@tanstack/react-router';
import { Plus, Timer } from 'lucide-react';
import { useCurrentWorkspace } from '@/api/queries.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { Button } from '@/ui/button.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { ChannelList } from './alerts/ChannelList.tsx';
import { ScheduleList } from './schedules/ScheduleList.tsx';

export const AUTOMATION_TABS = ['schedules', 'alerts', 'ci'] as const;
export type AutomationTab = (typeof AUTOMATION_TABS)[number];

// Schedules, alert channels and CI tokens: the tab is kept in the URL (?tab=).
export function AutomationPage({
  tab,
  onTab,
}: {
  tab: AutomationTab;
  onTab: (tab: AutomationTab) => void;
}) {
  const workspace = useCurrentWorkspace();
  const canWrite = workspace !== null && workspace.role !== 'viewer';
  return (
    <>
      <PageHeader
        title="Automation"
        description="Run tests on a timetable, tell your team when they start failing, and start runs from CI."
        actions={tab === 'schedules' && canWrite ? <NewScheduleButton /> : undefined}
      />
      <Tabs value={tab} onValueChange={(v) => onTab(v as AutomationTab)}>
        <TabsList className="px-6">
          <TabsTrigger value="schedules">Schedules</TabsTrigger>
          <TabsTrigger value="alerts">Alerts</TabsTrigger>
          <TabsTrigger value="ci">CI</TabsTrigger>
        </TabsList>
        <TabsContent value="schedules">
          <ScheduleList canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="alerts">
          <ChannelList canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="ci">
          <EmptyState icon={Timer} title="CI" body="API tokens come next." />
        </TabsContent>
      </Tabs>
    </>
  );
}

export function NewScheduleButton() {
  return (
    <Button asChild>
      <Link to="/automation/schedules/new">
        <Plus aria-hidden="true" />
        New schedule
      </Link>
    </Button>
  );
}
