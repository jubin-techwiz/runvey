import { Link } from '@tanstack/react-router';
import { Compass } from 'lucide-react';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { Button } from '@/ui/button.tsx';

export function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <section className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <Compass className="mb-4 size-8 text-muted-text" aria-hidden="true" />
      <h1 className="text-lg font-semibold">Page not found</h1>
      <p className="mt-2 text-sm text-muted-text">
        The page you're looking for doesn't exist or has moved.
      </p>
      <Button asChild className="mt-6">
        <Link to="/">Go to Home</Link>
      </Button>
    </section>
  );
}
