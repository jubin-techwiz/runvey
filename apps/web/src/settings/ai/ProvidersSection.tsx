import { type AiProvider, AiProvider as AiProviderSchema, PRESETS } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '@/api/client.ts';
import { aiProvidersQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { toast } from '@/components/Toaster.tsx';
import { SettingsCard } from '@/settings/SettingsPage.tsx';
import { Badge } from '@/ui/badge.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { ProviderForm } from './ProviderForm.tsx';
import { TestMessage } from './TestMessage.tsx';

const keyText = (p: AiProvider) =>
  p.hasKey ? 'Saved' : PRESETS[p.preset].keyRequired ? 'Missing' : 'None needed';

// The instance's providers (instance admins only): the list, Add and Edit, and the test bench.
export function ProvidersSection() {
  const providers = useQuery(aiProvidersQuery);
  const queryClient = useQueryClient();
  // 'new' for the Add form, a provider id for its Edit form.
  const [open, setOpen] = useState<string | null>(null);
  const list = providers.data?.providers ?? [];
  const editing = list.find((p) => p.id === open);

  const makeDefault = async (p: AiProvider) => {
    try {
      await api('PATCH', `/instance/ai/providers/${encodeURIComponent(p.id)}`, {
        body: { isDefault: true },
        schema: AiProviderSchema,
        workspaceId: null,
      });
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
      toast(`${p.label} is the default`);
    } catch (err) {
      toast(formErrorMessage(err));
    }
  };

  const addButton = (
    <Button onClick={() => setOpen('new')} disabled={open === 'new'}>
      Add provider
    </Button>
  );

  let body: ReactNode;
  if (providers.isPending) body = <Skeleton className="h-32 w-full" />;
  else if (providers.isError)
    body = (
      <ErrorState
        title="Couldn't load the providers"
        body={formErrorMessage(providers.error)}
        onRetry={() => void providers.refetch()}
      />
    );
  else if (list.length === 0)
    body =
      open === 'new' ? null : (
        <EmptyState
          icon={Sparkles}
          title="No AI provider yet"
          body="Add one to turn on AI help across Runvey: explaining failures, fixing selectors, suggesting assertions and the chat in the ✦ panel."
          action={addButton}
        />
      );
  else
    body = (
      <section
        aria-label="Providers, scrolls sideways"
        // A keyboard can scroll it sideways on a narrow screen (WCAG 2.1.1).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <table aria-label="Providers" className="w-full min-w-[40rem] text-left text-sm">
          <thead className="bg-surface text-xs text-muted-text">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Provider
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Model
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Key
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className="border-t border-border">
                <th scope="row" className="px-4 py-2 font-semibold text-text">
                  {p.label}
                </th>
                <td className="px-4 py-2 text-muted-text">{PRESETS[p.preset].label}</td>
                <td className="px-4 py-2 font-mono text-xs text-text">{p.model}</td>
                <td className="px-4 py-2 text-muted-text">{keyText(p)}</td>
                <td className="px-4 py-2">
                  {p.isDefault ? (
                    <Badge>Default</Badge>
                  ) : (
                    <Badge variant="outline">{p.enabled ? 'On' : 'Off'}</Badge>
                  )}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {!p.isDefault && p.enabled ? (
                    <Button variant="ghost" size="sm" onClick={() => void makeDefault(p)}>
                      Make default
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit ${p.label}`}
                    onClick={() => setOpen(p.id)}
                  >
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );

  return (
    <>
      <SettingsCard
        title="Providers"
        description="For the whole instance. Only instance admins see this."
      >
        <div className="grid gap-4">
          {list.length > 0 ? <div className="flex justify-end">{addButton}</div> : null}
          {body}
          {open === 'new' ? <ProviderForm onDone={() => setOpen(null)} /> : null}
          {editing ? (
            <ProviderForm key={editing.id} provider={editing} onDone={() => setOpen(null)} />
          ) : null}
        </div>
      </SettingsCard>
      {list.some((p) => p.enabled) ? (
        <TestMessage providers={list.filter((p) => p.enabled)} />
      ) : null}
    </>
  );
}
