import { conflict, HttpError, unavailable } from '../errors.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import type { EnvironmentService } from '../services/environment-service.ts';

export type EnvironmentSource = 'explicit' | 'item' | 'selected' | 'none';
export type RunEnvironmentChoice = { env?: EnvironmentRow; source: EnvironmentSource };

export const DELETED_OVERRIDE =
  "This test's environment was deleted. Choose another in its settings.";

export const ENVIRONMENT_UNAVAILABLE =
  "Runvey couldn't look up the run's environment. Try again in a moment.";

// A lookup that found nothing is undefined; any other failure (the database is down) is a 503,
// never mistaken for a deleted environment.
async function lookUp(
  environments: EnvironmentService,
  id: string,
): Promise<EnvironmentRow | undefined> {
  try {
    return await environments.forUse(id);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return undefined;
    if (err instanceof HttpError) throw err;
    throw Object.assign(unavailable(ENVIRONMENT_UNAVAILABLE), { cause: err });
  }
}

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
    const env = await lookUp(environments, input.item);
    if (!env) throw conflict(DELETED_OVERRIDE);
    return { env, source: 'item' };
  }
  const selected = await environments.selected(input.userId);
  if (selected) {
    const env = await lookUp(environments, selected);
    if (env) return { env, source: 'selected' };
  }
  return { source: 'none' };
}
