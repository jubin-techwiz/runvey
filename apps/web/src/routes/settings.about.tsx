import { createFileRoute } from '@tanstack/react-router';
import { aboutText } from '@/lib/about.ts';
import { SettingsPage } from '@/settings/SettingsPage.tsx';

export const Route = createFileRoute('/settings/about')({ component: AboutPage });

function AboutPage() {
  return (
    <SettingsPage title="About">
      <p className="text-sm text-muted-text">{aboutText()}</p>
    </SettingsPage>
  );
}
