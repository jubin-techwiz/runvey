import { createFileRoute } from '@tanstack/react-router';
import { LifeBuoy } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/help/')({ component: HelpPage });

function HelpPage() {
  return (
    <>
      <PageHeader title="Help" />
      <EmptyState
        icon={LifeBuoy}
        title="Help articles are on their way"
        body="Press ? any time to see keyboard shortcuts."
      />
    </>
  );
}
