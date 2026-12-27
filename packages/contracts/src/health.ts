import { z } from 'zod';

export const HealthResponse = z
  .object({
    status: z.literal('ok'),
    version: z.string(),
    uptimeSeconds: z.number().nonnegative(),
  })
  .meta({ id: 'HealthResponse' });

export type HealthResponse = z.infer<typeof HealthResponse>;

export const ReadyResponse = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('ready') }),
    z.object({
      status: z.literal('not-ready'),
      checks: z.object({ database: z.enum(['up', 'down']) }),
    }),
  ])
  .meta({ id: 'ReadyResponse' });

export type ReadyResponse = z.infer<typeof ReadyResponse>;
