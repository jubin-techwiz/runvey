import { createFileRoute } from '@tanstack/react-router';
import { Braces, ListChecks, Sparkles } from 'lucide-react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/')({ component: HomePage });

function HomePage() {
  return (
    <>
      <PageHeader title="Home" />
      <EmptyState
        icon={Sparkles}
        title="Welcome to Runvey"
        body="Import an API, create your first test and run it. Your failures and recent work will appear here."
        action={
          <>
            <ComingSoonAction label="Import API" icon={Braces} />
            <ComingSoonAction label="New test" icon={ListChecks} />
          </>
        }
      />
    </>
  );
}
