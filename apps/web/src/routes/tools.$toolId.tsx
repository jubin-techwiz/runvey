import { createFileRoute, notFound } from '@tanstack/react-router';
import { Wrench } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { findTool } from '@/tools/registry.ts';

export const Route = createFileRoute('/tools/$toolId')({
  loader: ({ params }) => {
    const tool = findTool(params.toolId);
    if (!tool) throw notFound();
    return tool;
  },
  component: ToolPage,
});

function ToolPage() {
  const tool = Route.useLoaderData();
  return (
    <>
      <PageHeader title={tool.name} />
      <EmptyState icon={Wrench} title={`${tool.name} is coming soon`} body={tool.description} />
    </>
  );
}
