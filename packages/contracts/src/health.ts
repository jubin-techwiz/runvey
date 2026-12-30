import { z } from 'zod';

export const HealthResponse = z
  .object({
    status: z.literal('ok'),
    version: z.string(),
    uptimeSeconds: z.number().nonnegative(),
  })
  .meta({ id: 'HealthResponse' });

export type HealthResponse = z.infer<typeof HealthResponse>;

// Browser steps' Chromium. Reported, never a reason to be not ready: API tests still work.
const BrowserCheck = z.enum(['ready', 'not-installed', 'unavailable']);

export const ReadyResponse = z
  .discriminatedUnion('status', [
    z.object({
      status: z.literal('ready'),
      checks: z.object({ database: z.literal('up'), browser: BrowserCheck }),
    }),
    z.object({
      status: z.literal('not-ready'),
      checks: z.object({ database: z.enum(['up', 'down']), browser: BrowserCheck }),
    }),
  ])
  .meta({ id: 'ReadyResponse' });

export type ReadyResponse = z.infer<typeof ReadyResponse>;
