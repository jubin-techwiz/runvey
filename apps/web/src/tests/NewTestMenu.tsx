import { Suite, TestCase, type TestKind, Workflow } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Braces, ChevronDown, MousePointerClick, Network, Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '@/api/client.ts';
import { TEST_PATHS, useCurrentWorkspaceId } from '@/api/queries.ts';
import { BrowserFlowPicker } from '@/api-draft/BrowserFlowPicker.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { toast } from '@/components/Toaster.tsx';
import { Button } from '@/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { kindIcon } from './kind.ts';

const BLANK: Record<TestKind, { name: string; hint: string; label: string }> = {
  'test-case': {
    label: 'Test case',
    name: 'Untitled test case',
    hint: 'one request with assertions',
  },
  workflow: { label: 'Workflow', name: 'Untitled workflow', hint: 'steps that pass values along' },
  suite: { label: 'Suite', name: 'Untitled suite', hint: 'a set of tests run in order' },
};

// A blank test case starts as a GET of the environment's base URL; the editor fills in the rest.
async function createBlank(kind: TestKind, workspaceId: string | null): Promise<string> {
  const path = `/${TEST_PATHS[kind]}`;
  const name = BLANK[kind].name;
  if (kind === 'test-case') {
    const body = { name, request: { method: 'GET', url: '/' } };
    return (await api('POST', path, { schema: TestCase, body, workspaceId })).id;
  }
  if (kind === 'workflow')
    return (await api('POST', path, { schema: Workflow, body: { name }, workspaceId })).id;
  return (await api('POST', path, { schema: Suite, body: { name }, workspaceId })).id;
}

function Item({
  icon,
  title,
  hint,
  soon,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  soon?: boolean;
}) {
  return (
    <span className="flex items-start gap-2">
      <span className="mt-0.5 text-muted-text">{icon}</span>
      <span className="grid gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          {title}
          {soon ? (
            <span className="rounded-sm border border-border px-1 text-[0.6875rem] font-normal text-muted-text">
              Coming soon
            </span>
          ) : null}
        </span>
        <span className="text-xs text-muted-text">{hint}</span>
      </span>
    </span>
  );
}

// New test: from an API, recorded in a browser, or blank. AI is shown, disabled, as what is coming.
export function NewTestMenu({ onFromApi }: { onFromApi: () => void }) {
  const workspaceId = useCurrentWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [fromFlow, setFromFlow] = useState(false);

  const blank = async (kind: TestKind) => {
    try {
      const testId = await createBlank(kind, workspaceId);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      await navigate({ to: '/tests/$testId', params: { testId }, search: { kind } });
    } catch (err) {
      toast(formErrorMessage(err));
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>
            <Plus aria-hidden="true" />
            New test
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="New test" className="w-72">
          <DropdownMenuItem onSelect={onFromApi}>
            <Item
              icon={<Braces className="size-4" aria-hidden="true" />}
              title="From an API"
              hint="One test case per endpoint you pick"
            />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void navigate({ to: '/tests/record' })}>
            <Item
              icon={<MousePointerClick className="size-4" aria-hidden="true" />}
              title="Record in browser"
              hint="Click through your app; Runvey writes the steps"
            />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setFromFlow(true)}>
            <Item
              icon={<Network className="size-4" aria-hidden="true" />}
              title="From a browser flow"
              hint="An API workflow from the calls a browser workflow makes"
            />
          </DropdownMenuItem>
          <DropdownMenuItem disabled>
            <Item
              icon={<Sparkles className="size-4" aria-hidden="true" />}
              title="Describe to AI"
              hint="Say what to check in plain words"
              soon
            />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-text">Blank</DropdownMenuLabel>
          {(Object.keys(BLANK) as TestKind[]).map((kind) => {
            const Icon = kindIcon(kind);
            return (
              <DropdownMenuItem key={kind} onSelect={() => void blank(kind)}>
                <Item
                  icon={<Icon className="size-4" aria-hidden="true" />}
                  title={BLANK[kind].label}
                  hint={BLANK[kind].hint}
                />
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <BrowserFlowPicker open={fromFlow} onOpenChange={setFromFlow} workspaceId={workspaceId} />
    </>
  );
}
