import type { TestKind } from '@runvey/contracts';
import { FileCheck2, type LucideIcon, Route as RouteIcon, Rows3 } from 'lucide-react';

export const TEST_KINDS = ['test-case', 'workflow', 'suite'] as const satisfies readonly TestKind[];

const LABELS: Record<TestKind, string> = {
  'test-case': 'Test case',
  workflow: 'Workflow',
  suite: 'Suite',
};

const ICONS: Record<TestKind, LucideIcon> = {
  'test-case': FileCheck2,
  workflow: RouteIcon,
  suite: Rows3,
};

export const kindLabel = (kind: TestKind): string => LABELS[kind];
export const kindIcon = (kind: TestKind): LucideIcon => ICONS[kind];
export const isTestKind = (v: unknown): v is TestKind =>
  typeof v === 'string' && (TEST_KINDS as readonly string[]).includes(v);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
