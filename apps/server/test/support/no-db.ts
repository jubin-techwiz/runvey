import type { DbHandle } from '../../src/db/client.ts';

// For tests of routes that never touch the database: any use fails loudly.
export const noDb: DbHandle = {
  db: new Proxy({} as DbHandle['db'], {
    get() {
      throw new Error('This test app has no database');
    },
  }),
  kind: 'pglite',
  close: async () => {},
};
