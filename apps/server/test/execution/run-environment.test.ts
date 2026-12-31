import { describe, expect, it } from 'vitest';
import { notFound } from '../../src/errors.ts';
import { DELETED_OVERRIDE, resolveRunEnvironment } from '../../src/execution/run-environment.ts';
import type { EnvironmentRow } from '../../src/repositories/environment-repository.ts';
import type { EnvironmentService } from '../../src/services/environment-service.ts';

const row = { id: 'e1', name: 'Staging' } as EnvironmentRow;

// Only the two lookups resolveRunEnvironment makes.
const environments = (
  forUse: (id: string) => Promise<EnvironmentRow>,
  selected: string | null = null,
) => ({ forUse, selected: async () => selected }) as unknown as EnvironmentService;

const dbDown = async (): Promise<EnvironmentRow> => {
  throw new Error('connection terminated unexpectedly');
};

describe('resolveRunEnvironment', () => {
  it('a database error resolving the environment is not reported as deleted', async () => {
    const own = resolveRunEnvironment(environments(dbDown), { item: 'e1', userId: 'u1' });
    await expect(own).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
    await expect(own).rejects.not.toMatchObject({ message: DELETED_OVERRIDE });

    // The header's environment isn't quietly dropped either: the run would go nowhere.
    const picked = resolveRunEnvironment(environments(dbDown, 'e1'), { item: null, userId: 'u1' });
    await expect(picked).rejects.toMatchObject({ status: 503, code: 'UNAVAILABLE' });
  });

  it("a test's own environment that is gone is refused as deleted", async () => {
    const gone = async (): Promise<EnvironmentRow> => {
      throw notFound('No such environment.');
    };
    await expect(
      resolveRunEnvironment(environments(gone), { item: 'e1', userId: 'u1' }),
    ).rejects.toMatchObject({ status: 409, message: DELETED_OVERRIDE });
    // A header choice that's gone falls back to none, as before.
    await expect(
      resolveRunEnvironment(environments(gone, 'e9'), { item: null, userId: 'u1' }),
    ).resolves.toEqual({ source: 'none' });
  });

  it('says where the environment came from', async () => {
    const ok = async () => row;
    await expect(
      resolveRunEnvironment(environments(ok), { item: 'e1', userId: 'u1' }),
    ).resolves.toEqual({ env: row, source: 'item' });
    await expect(
      resolveRunEnvironment(environments(ok, 'e1'), { item: null, userId: 'u1' }),
    ).resolves.toEqual({ env: row, source: 'selected' });
  });
});
