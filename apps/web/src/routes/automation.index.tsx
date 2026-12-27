import { createFileRoute } from '@tanstack/react-router';
import { Plus, Timer } from 'lucide-react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/automation/')({ component: AutomationPage });

function AutomationPage() {
  return (
    <>
      <PageHeader
        title="Automation"
        actions={<ComingSoonAction label="New schedule" icon={Plus} />}
      />
      <EmptyState
        icon={Timer}
        title="Nothing automated yet"
        body="Schedule runs, connect CI and send alerts when something fails."
      />
    </>
  );
}
