import { z } from 'zod';
import { RunStatus, TestKind } from './kinds.ts';

// The most CI runs a workspace may have waiting at once; the next is 429 QUEUE_FULL.
export const MAX_WAITING_CI_RUNS = 50;
// The longest a status request may be held open (?wait=, seconds).
export const MAX_CI_WAIT_SECONDS = 120;

const Ref = z.string().trim().min(1).max(200);

export const CiTargets = z
  .object({
    targets: z.array(z.object({ kind: TestKind, id: z.string(), name: z.string() })),
    environments: z.array(z.object({ id: z.string(), name: z.string(), protected: z.boolean() })),
  })
  .meta({ id: 'CiTargets' });
export type CiTargets = z.infer<typeof CiTargets>;

// A target and an environment by id, or by name (case and surrounding spaces ignored). Without an
// environment the target's own is used, else none: never one picked in a browser.
export const StartCiRunRequest = z
  .object({
    target: z
      .object({ kind: TestKind.optional(), id: Ref.optional(), name: Ref.optional() })
      .strict()
      .refine(
        (t) => t.id !== undefined || t.name !== undefined,
        'Give the target an id or a name.',
      ),
    environment: z
      .object({ id: Ref.optional(), name: Ref.optional() })
      .strict()
      .refine(
        (e) => e.id !== undefined || e.name !== undefined,
        'Give the environment an id or a name.',
      )
      .optional(),
  })
  .strict()
  .meta({ id: 'StartCiRunRequest' });
export type StartCiRunRequest = z.infer<typeof StartCiRunRequest>;

export const CiRunQuery = z.object({
  wait: z.coerce.number().int().min(0).max(MAX_CI_WAIT_SECONDS).default(0),
});
export type CiRunQuery = z.infer<typeof CiRunQuery>;

export const CiRun = z
  .object({
    id: z.string(),
    status: RunStatus,
    // True once the status is final.
    finished: z.boolean(),
    target: z.object({ kind: TestKind, id: z.string(), name: z.string() }),
    environment: z.object({ id: z.string(), name: z.string() }).nullable(),
    counts: z.object({
      total: z.number().int(),
      passed: z.number().int(),
      failed: z.number().int(),
      skipped: z.number().int(),
    }),
    failure: z.object({ stepName: z.string(), message: z.string() }).nullable(),
    durationMs: z.number().int().nullable(),
    statusUrl: z.string(),
    junitUrl: z.string(),
    // The run in Runvey's web app.
    runUrl: z.string(),
  })
  .meta({ id: 'CiRun' });
export type CiRun = z.infer<typeof CiRun>;
