import { Wrench } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState.tsx';
import type { ToolProps } from './registry.ts';

// A tool whose screen isn't built yet.
export default function ComingSoonTool({ name }: ToolProps) {
  return <EmptyState icon={Wrench} title={`${name} is coming soon`} body="It isn't ready yet." />;
}
