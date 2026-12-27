import { loadEnv } from '../../src/config/env.ts';

// Settings for tests: quiet logs and an embedded database URL (tests pass their own db handle).
export const testEnv = loadEnv({ LOG_LEVEL: 'fatal', DATABASE_URL: 'pglite:memory' });
