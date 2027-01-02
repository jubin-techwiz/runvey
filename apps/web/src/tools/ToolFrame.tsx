import { Link } from '@tanstack/react-router';
import { CircleHelp } from 'lucide-react';
import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react';
import { PageHeader } from '@/components/PageHeader.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import type { Tool, ToolProps } from './registry.ts';

const loaded = new Map<string, ComponentType<ToolProps>>();
function toolComponent(tool: Tool): ComponentType<ToolProps> {
  let C = loaded.get(tool.id);
  if (!C) {
    C = lazy(tool.load);
    loaded.set(tool.id, C);
  }
  return C;
}

// A tool's body, with Clear (which starts it afresh: tools keep nothing).
export function useToolBody(tool: Tool, seed: unknown) {
  const [round, setRound] = useState(0);
  const [first, setFirst] = useState(true);
  const Component = toolComponent(tool);
  const body = (
    <Suspense
      fallback={<Skeleton className="h-48" role="status" aria-label={`Loading ${tool.name}`} />}
    >
      <Component key={round} name={tool.name} {...(first && seed !== undefined ? { seed } : {})} />
    </Suspense>
  );
  const clear = () => {
    setFirst(false);
    setRound((r) => r + 1);
  };
  return { body, clear };
}

// Help opens the tool's own reference article (each tool's id is its article's id).
export function ToolActions({ tool, onClear }: { tool: Tool; onClear: () => void }) {
  return (
    <>
      <Button asChild variant="ghost" size="sm">
        <Link to="/help/$articleId" params={{ articleId: tool.id }}>
          <CircleHelp aria-hidden="true" />
          Help
        </Link>
      </Button>
      <Button variant="outline" size="sm" onClick={onClear}>
        Clear
      </Button>
    </>
  );
}

// A direct visit to /tools/<id>: the same tool as a page.
export function ToolPage({ tool }: { tool: Tool }) {
  const { body, clear } = useToolBody(tool, undefined);
  return (
    <>
      <PageHeader
        title={tool.name}
        description={tool.description}
        actions={<ToolActions tool={tool} onClear={clear} />}
      />
      <ToolBodyFrame>{body}</ToolBodyFrame>
    </>
  );
}

export function ToolBodyFrame({ children }: { children: ReactNode }) {
  return <div className="min-h-0 px-6 py-5">{children}</div>;
}
