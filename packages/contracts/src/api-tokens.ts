import { z } from 'zod';

export const MAX_API_TOKENS = 50;

export const TOKEN_SHOWN_ONCE = "Copy this token now. You won't see it again.";

// read: see runs. run: start them too (run includes read).
export const ApiTokenScope = z.enum(['read', 'run']).meta({ id: 'ApiTokenScope' });
export type ApiTokenScope = z.infer<typeof ApiTokenScope>;

// A token for CI, acting as the workspace (not as a person). The secret is shown once, on create;
// Runvey keeps only its SHA-256 and its first 12 characters (prefix), to tell tokens apart.
export const ApiToken = z
  .object({
    id: z.string(),
    name: z.string(),
    scope: ApiTokenScope,
    prefix: z.string(),
    // Lets runs on a protected (production) environment start without a person to confirm.
    allowProduction: z.boolean(),
    // Null: never expires.
    expiresAt: z.iso.datetime().nullable(),
    expired: z.boolean(),
    lastUsedAt: z.iso.datetime().nullable(),
    // Who created it, by display name; null once that account is gone.
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'ApiToken' });
export type ApiToken = z.infer<typeof ApiToken>;

export const ApiTokenList = z.object({ tokens: z.array(ApiToken) }).meta({ id: 'ApiTokenList' });
export type ApiTokenList = z.infer<typeof ApiTokenList>;

export const CreateApiTokenRequest = z
  .object({
    name: z.string().trim().min(1, 'Give it a name.').max(200),
    scope: ApiTokenScope,
    // 90 days unless chosen; null (never) has to be sent on purpose.
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).default(90),
    allowProduction: z.boolean().default(false),
  })
  .strict()
  .meta({ id: 'CreateApiTokenRequest' });
export type CreateApiTokenRequest = z.infer<typeof CreateApiTokenRequest>;

export const CreatedApiToken = z
  .object({ token: ApiToken, secret: z.string() })
  .meta({ id: 'CreatedApiToken' });
export type CreatedApiToken = z.infer<typeof CreatedApiToken>;
