import type { EnvironmentGap, TestKind } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import { environmentCheckQuery, testQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { cn } from '@/lib/utils.ts';

// What an environment lacks for a test (spec §5.5), in one sentence per gap. A warning: it never
// disables Run or Save, since a partly covered test still gives useful results.

type Env = { id: string; name: string } | null;

const listOf = (names: readonly string[]) =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const requests = (n: number) => `${n} ${n === 1 ? 'request' : 'requests'}`;

// The sentence for one gap, and the label of a link to the environment's settings, if any.
function sentence(gap: EnvironmentGap, env: Env, kind: TestKind): { text: string; link?: string } {
  switch (gap.kind) {
    case 'api':
      return env
        ? {
            text: `${env.name} has no URL for ${gap.apiName}, so ${requests(gap.uses)} will fail.`,
            link: 'Add it',
          }
        : { text: `Pick an environment, or give ${gap.apiName} a base URL.` };
    case 'shared-fallback':
      return {
        text: `${listOf(gap.apiNames)} both use ${env?.name}'s fallback URL. Give each its own URL.`,
        link: `Open ${env?.name}`,
      };
    case 'name':
      return { text: `Nothing in ${env?.name} defines {{${gap.name}}}.` };
    case 'hidden-web-app': {
      const owner = kind === 'workflow' ? "This workflow's" : `${gap.by}'s`;
      return { text: `${owner} variable ${gap.name} hides ${env?.name}'s web app ${gap.name}.` };
    }
  }
}

const keyOf = (g: EnvironmentGap) =>
  g.kind === 'shared-fallback'
    ? `${g.kind}:${g.apiNames.join(',')}`
    : g.kind === 'api'
      ? `${g.kind}:${g.apiName}`
      : `${g.kind}:${g.name}`;

function Sentence({
  gap,
  environment,
  kind,
}: {
  gap: EnvironmentGap;
  environment: Env;
  kind: TestKind;
}) {
  const { text, link } = sentence(gap, environment, kind);
  return (
    <span>
      <span>{text}</span>
      {link && environment ? (
        <>
          {' '}
          <Link
            to="/settings/environments"
            search={{ env: environment.id }}
            className="font-medium text-text underline underline-offset-2"
          >
            {link}
          </Link>
        </>
      ) : null}
    </span>
  );
}

export function EnvironmentGaps({
  environment,
  kind,
  gaps,
  panel = false,
}: {
  environment: Env;
  kind: TestKind;
  gaps: readonly EnvironmentGap[];
  // The suite page's box, with a title and a closing line; otherwise compact lines.
  panel?: boolean;
}) {
  if (gaps.length === 0) return null;
  const word = kind === 'test-case' ? 'test' : kind;
  const title = environment
    ? `${environment.name} is missing ${gaps.length === 1 ? 'one thing' : `${gaps.length} things`} this ${word} needs`
    : `This ${word} needs an environment`;
  const items = (
    <ul className={cn('grid gap-1', panel && 'mt-1')}>
      {gaps.map((g) => (
        <li key={keyOf(g)} className="flex items-start gap-1.5">
          {panel ? null : (
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
          )}
          <Sentence gap={g} environment={environment} kind={kind} />
        </li>
      ))}
    </ul>
  );
  if (!panel) {
    return (
      <div role="status" aria-label={title} className="text-xs text-text">
        {items}
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-label={title}
      className="flex gap-3 rounded-lg border border-warning/60 bg-surface p-3 text-sm text-text"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {items}
        <p className="mt-1 text-xs text-muted-text">
          You can still run it: only the steps that need these will fail.
        </p>
      </div>
    </div>
  );
}

// Checks one environment (null: none) for a test and shows what it lacks.
export function EnvironmentCheckFor({
  environment,
  target,
  version,
  panel,
}: {
  environment: Env;
  target: { kind: TestKind; id: string };
  version?: string;
  panel?: boolean;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const check = useQuery(
    environmentCheckQuery(workspaceId, environment?.id ?? null, target, version),
  );
  if (!check.data) return null;
  return (
    <EnvironmentGaps
      environment={environment}
      kind={target.kind}
      gaps={check.data.gaps}
      {...(panel ? { panel } : {})}
    />
  );
}

// Where a schedule or CI run goes when no environment is chosen: a suite runs with none; a test or
// workflow on its own. undefined while that is still loading.
export function useRunEnvironment(
  target: { kind: TestKind; id: string },
  chosenId: string,
  environments: ReadonlyArray<{ id: string; name: string }>,
): Env | undefined {
  const workspaceId = useCurrentWorkspaceId();
  const needsOwn = chosenId === '' && target.kind !== 'suite' && target.id !== '';
  const own = useQuery({
    ...testQuery(workspaceId, target.kind, target.id),
    enabled: needsOwn && workspaceId !== null,
  });
  const byId = (id: string | null | undefined) => environments.find((e) => e.id === id) ?? null;
  if (chosenId !== '') return byId(chosenId);
  if (!needsOwn) return null;
  if (!own.data) return undefined;
  const ownId = 'environmentId' in own.data ? own.data.environmentId : null;
  return byId(ownId);
}
