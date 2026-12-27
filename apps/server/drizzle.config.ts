import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations from src/db/schema: pnpm --filter @runvey/server db:generate
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
