import { createFileRoute, Link } from '@tanstack/react-router';
import { Braces, ListChecks, Sparkles } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { Button } from '@/ui/button.tsx';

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
            <Button asChild>
              <Link to="/apis/import">
                <Braces aria-hidden="true" />
                Import API
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/tests">
                <ListChecks aria-hidden="true" />
                New test
              </Link>
            </Button>
          </>
        }
      />
    </>
  );
}
