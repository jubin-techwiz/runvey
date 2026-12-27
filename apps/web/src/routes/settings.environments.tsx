import { createFileRoute } from '@tanstack/react-router';
import { SettingsPage } from '@/settings/SettingsPage.tsx';

export const Route = createFileRoute('/settings/environments')({ component: EnvironmentsPage });

// Replaced by the environment editor (Task 15).
function EnvironmentsPage() {
  return <SettingsPage title="Environments">{null}</SettingsPage>;
}
