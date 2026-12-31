import type { RunSummary, TestKind } from '@runvey/contracts';

export type EnvironmentSource = RunSummary['environmentSource'];

// Why a run goes where it goes, in the words the Run controls and run detail use.
export function sourceLabel(source: EnvironmentSource, kind: TestKind): string {
  switch (source) {
    case 'explicit':
      return 'chosen for this run';
    case 'item':
      return kind === 'workflow' ? 'set on this workflow' : 'set on this test';
    case 'selected':
      return 'selected in the header';
    case 'none':
      return '';
  }
}

// "Runs on Staging · selected in the header", or "Runs with no environment".
export function runLine(
  environment: { name: string } | null,
  source: EnvironmentSource,
  kind: TestKind,
): string {
  if (source === 'item' && !environment)
    return `This ${kind === 'workflow' ? 'workflow' : 'test'}'s environment was deleted`;
  if (!environment || source === 'none') return 'Runs with no environment';
  return `Runs on ${environment.name} · ${sourceLabel(source, kind)}`;
}
