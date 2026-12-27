import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// The web build sits beside the server in the monorepo: apps/server/dist/config → apps/web/dist.
export function webDistDirFrom(moduleUrl: string): string {
  return fileURLToPath(new URL('../../../web/dist', moduleUrl));
}

const LogLevel = z.enum(['fatal', 'error', 'warn', 'info', 'debug']);

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: LogLevel.default('info'),
  SERVE_WEB: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  WEB_DIST_DIR: z
    .string()
    .min(1)
    .default(webDistDirFrom(import.meta.url)),
  // postgres://… in production; pglite:memory or pglite:<dir> for tests and trying Runvey.
  DATABASE_URL: z
    .string({ error: 'Required: a postgres:// URL (or pglite: for local use)' })
    .regex(
      /^(postgres(ql)?:\/\/|pglite:)/,
      'Must start with postgres://, postgresql:// or pglite:',
    ),
  // Files Runvey keeps outside the database: uploaded blobs and, if generated, the encryption key.
  RUNVEY_DATA_DIR: z.string().min(1).default('./data'),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}
