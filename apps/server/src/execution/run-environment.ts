import { conflict } from '../errors.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import type { EnvironmentService } from '../services/environment-service.ts';

export type EnvironmentSource = 'explicit' | 'item' | 'selected' | 'none';
export type RunEnvironmentChoice = { env?: EnvironmentRow; source: EnvironmentSource };

export const DELETED_OVERRIDE =
  "This test's environment was deleted. Choose another in its settings.";

// Where a run goes: the environment named for this run (null for none), then the test's own, then
// the person's selected one, then none. A named environment that doesn't exist is 404, and a test
// whose own environment was deleted is refused (409): neither ever falls through to another one.
export async function resolveRunEnvironment(
  environments: EnvironmentService,
  input: { explicit?: string | null | undefined; item: string | null; userId: string },
): Promise<RunEnvironmentChoice> {
  if (input.explicit !== undefined) {
    return input.explicit === null
      ? { source: 'explicit' }
      : { env: await environments.forUse(input.explicit), source: 'explicit' };
  }
  if (input.item) {
    const env = await environments.forUse(input.item).catch(() => undefined);
    if (!env) throw conflict(DELETED_OVERRIDE);
    return { env, source: 'item' };
  }
  const selected = await environments.selected(input.userId);
  if (selected) {
    const env = await environments.forUse(selected).catch(() => undefined);
    if (env) return { env, source: 'selected' };
  }
  return { source: 'none' };
}
