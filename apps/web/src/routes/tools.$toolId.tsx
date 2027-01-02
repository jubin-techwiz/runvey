import { createFileRoute, notFound } from '@tanstack/react-router';
import { findTool } from '@/tools/registry.ts';
import { ToolPage } from '@/tools/ToolFrame.tsx';

export const Route = createFileRoute('/tools/$toolId')({
  loader: ({ params }) => {
    const tool = findTool(params.toolId);
    if (!tool) throw notFound();
    return tool;
  },
  component: ToolRoute,
});

function ToolRoute() {
  const tool = Route.useLoaderData();
  return <ToolPage key={tool.id} tool={tool} />;
}
