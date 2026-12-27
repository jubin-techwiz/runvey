import { Lock } from 'lucide-react';

export function NoPermission() {
  return (
    <section className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <Lock className="mb-4 size-8 text-muted-text" aria-hidden="true" />
      <h1 className="text-lg font-semibold">You don't have access to this</h1>
      <p className="mt-2 text-sm text-muted-text">Ask a workspace admin for access.</p>
    </section>
  );
}
