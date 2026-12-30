import type { WorkflowContent, WorkflowStep } from '@runvey/contracts';

// Workflow versions: what a version keeps, when a save counts as a change, and the one-line
// summary each version shows in History.

export const MAX_SUMMARY = 200;

export function contentOf(row: WorkflowContent): WorkflowContent {
  return {
    name: row.name,
    description: row.description,
    tags: row.tags,
    environmentId: row.environmentId,
    variables: row.variables,
    steps: row.steps,
  };
}

// JSON with object keys sorted, so two values that differ only in key order compare equal.
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
}

export function sameContent(a: WorkflowContent, b: WorkflowContent): boolean {
  return canonical(contentOf(a)) === canonical(contentOf(b));
}

function stepChanges(before: readonly WorkflowStep[], after: readonly WorkflowStep[]): string[] {
  const was = new Map(before.map((s) => [s.id, s]));
  const now = new Set(after.map((s) => s.id));
  const parts: string[] = [];
  for (const s of after) if (!was.has(s.id)) parts.push(`Added step "${s.name}"`);
  for (const s of before) if (!now.has(s.id)) parts.push(`Removed step "${s.name}"`);
  for (const [i, s] of after.entries()) {
    const old = was.get(s.id);
    if (old && canonical(old) !== canonical(s)) parts.push(`Changed step ${i + 1} "${s.name}"`);
  }
  const kept = (steps: readonly WorkflowStep[], other: Set<string>) =>
    steps.filter((s) => other.has(s.id)).map((s) => s.id);
  const order = kept(before, now).join('\n');
  if (order !== kept(after, new Set(was.keys())).join('\n')) parts.push('Reordered steps');
  return parts;
}

// "Created" for a new workflow; otherwise what changed, joined with "; " and cut to 200
// characters. Empty when nothing changed.
export function summarizeChange(before: WorkflowContent | null, after: WorkflowContent): string {
  if (!before) return 'Created';
  const parts: string[] = [];
  if (before.name !== after.name) parts.push(`Renamed to "${after.name}"`);
  parts.push(...stepChanges(before.steps, after.steps));
  if (canonical(before.variables) !== canonical(after.variables)) parts.push('Changed variables');
  if (before.environmentId !== after.environmentId) parts.push('Changed the environment');
  if (before.description !== after.description || canonical(before.tags) !== canonical(after.tags))
    parts.push('Changed the description or tags');
  const text = parts.join('; ');
  return text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1)}…` : text;
}
