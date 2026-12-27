import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '@/components/PageHeader.tsx';
import { aboutText } from '@/lib/about.ts';

export const Route = createFileRoute('/settings/')({ component: SettingsPage });

function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="max-w-2xl px-6 py-6">
        <section aria-labelledby="settings-about" className="rounded-lg border bg-surface p-5">
          <h2 id="settings-about" className="text-sm font-semibold">
            About
          </h2>
          <p className="mt-2 text-sm text-muted-text">{aboutText()}</p>
        </section>
      </div>
    </>
  );
}
