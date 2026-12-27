import type { ReactNode } from 'react';
import { useDocumentTitle } from '@/lib/document-title.ts';

// One Settings section: its title, a line about what it covers, and its content.
export function SettingsPage({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  useDocumentTitle(`${title} · Settings`);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-6 md:px-8">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight text-text">{title}</h1>
          {description ? <p className="mt-1 text-sm text-muted-text">{description}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}

// A titled block inside a Settings section.
export function SettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const id = `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <section aria-labelledby={id} className="rounded-lg border border-border bg-surface p-5">
      <h2 id={id} className="text-sm font-semibold text-text">
        {title}
      </h2>
      {description ? <p className="mt-1 text-sm text-muted-text">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}
