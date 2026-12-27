import type { ReactNode } from 'react';
import { Wordmark } from '@/app-shell/Logo.tsx';
import { useDocumentTitle } from '@/lib/document-title.ts';

// The signed-out pages: a centred card with the logo, no app shell around it.
export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  useDocumentTitle(title);
  return (
    <div className="w-full max-w-sm">
      <div className="mb-6 flex justify-center">
        <Wordmark />
      </div>
      <section className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-text">{title}</h1>
        {description ? <div className="mt-1 text-sm text-muted-text">{description}</div> : null}
        <div className="mt-5">{children}</div>
      </section>
    </div>
  );
}
