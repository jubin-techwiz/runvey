import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { KeyOptions } from '../security/encryption.ts';
import type { NetPolicy } from '../security/net-guard.ts';

// The web build sits beside the server in the monorepo: apps/server/dist/config → apps/web/dist.
export function webDistDirFrom(moduleUrl: string): string {
  return fileURLToPath(new URL('../../../web/dist', moduleUrl));
}

const LogLevel = z.enum(['fatal', 'error', 'warn', 'info', 'debug']);

const flag = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((v) => v === 'true');

// Express's "trust proxy": false, true, a hop count, or a comma-separated list of addresses/subnets.
const TrustProxy = z
  .string()
  .default('false')
  .transform((v): boolean | number | string => {
    const value = v.trim();
    if (value === 'true' || value === 'false') return value === 'true';
    if (/^\d+$/.test(value)) return Number(value);
    return value;
  });

const EnvSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: LogLevel.default('info'),
    SERVE_WEB: flag('false'),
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
    // Outbound requests (see security/net-guard.ts). Cloud-metadata addresses are always refused.
    RUNVEY_BLOCK_PRIVATE_NETWORKS: flag('false'),
    RUNVEY_ALLOWED_PRIVATE_HOSTS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      ),
    RUNVEY_MAX_RESPONSE_MB: z.coerce.number().positive().max(1024).default(25),
    // Runs. Steps count nested workflows' steps; history is top-level runs kept per workspace.
    RUNVEY_RUN_MAX_STEPS: z.coerce.number().int().min(1).max(20_000).default(2000),
    RUNVEY_RUN_MAX_DEPTH: z.coerce.number().int().min(1).max(50).default(10),
    RUNVEY_RUN_MAX_SECONDS: z.coerce.number().int().min(10).max(86_400).default(1800),
    RUNVEY_MAX_CONCURRENT_RUNS: z.coerce.number().int().min(1).max(32).default(4),
    RUNVEY_RUN_HISTORY_LIMIT: z.coerce.number().int().min(50).max(100_000).default(1000),
    // Schedules. Off: they don't start by themselves (Run now still works). A run due longer ago
    // than RUNVEY_SCHEDULE_MISSED_AFTER_SECONDS counts as missed.
    RUNVEY_SCHEDULER: z.enum(['on', 'off']).default('on'),
    RUNVEY_SCHEDULER_TICK_SECONDS: z.coerce.number().int().min(1).max(60).default(5),
    RUNVEY_SCHEDULE_MISSED_AFTER_SECONDS: z.coerce.number().int().min(10).max(3600).default(60),
    // Email alerts. Without a host and a sender, email channels can't be created. SECURE defaults to
    // on for port 465 (implicit TLS); other ports upgrade with STARTTLS when the server offers it.
    RUNVEY_SMTP_HOST: z.string().trim().min(1).optional(),
    RUNVEY_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    RUNVEY_SMTP_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    RUNVEY_SMTP_USER: z.string().min(1).optional(),
    RUNVEY_SMTP_PASSWORD: z.string().min(1).optional(),
    RUNVEY_SMTP_PASSWORD_FILE: z.string().min(1).optional(),
    RUNVEY_SMTP_FROM: z.string().trim().min(3).max(320).optional(),
    // The largest file an API request may send, in MB.
    RUNVEY_MAX_REQUEST_FILE_MB: z.coerce.number().int().min(1).max(100).default(10),
    // Versions kept per workflow (the current one is never removed).
    RUNVEY_WORKFLOW_VERSIONS: z.coerce.number().int().min(1).max(1000).default(50),
    // The most step data one run stores; later steps are stored without bodies.
    RUNVEY_RUN_MAX_STORED_MB: z.coerce.number().int().min(5).max(2000).default(50),
    // Browser steps (see browser/launch-chromium.ts). The sandbox: auto falls back with a warning.
    RUNVEY_BROWSER_SANDBOX: z.enum(['auto', 'on', 'off']).default('auto'),
    RUNVEY_MAX_BROWSER_SESSIONS: z.coerce.number().int().min(1).max(32).default(4),
    RUNVEY_BROWSER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    // Encryption of stored secrets (see security/encryption.ts). Without either, a key is generated
    // once in RUNVEY_DATA_DIR.
    RUNVEY_ENCRYPTION_KEY_FILE: z.string().min(1).optional(),
    RUNVEY_ENCRYPTION_KEY: z.string().min(1).optional(),
    RUNVEY_ENCRYPTION_KEY_PREV: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    // Sign-in. Cookies are Secure on HTTPS requests ("auto"), always ("true") or never ("false").
    RUNVEY_SECURE_COOKIES: z.enum(['auto', 'true', 'false']).default('auto'),
    // Set when Runvey runs behind a reverse proxy, so client addresses and https are read correctly.
    RUNVEY_TRUST_PROXY: TrustProxy,
    // The address people open Runvey at, e.g. https://runvey.example.com. Trusted as a request origin.
    RUNVEY_PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
    RUNVEY_SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(43_200).default(720),
    RUNVEY_SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    // AI. 1 swaps every provider for a scripted fake (tests and e2e runs); refused in production.
    RUNVEY_AI_FAKE: z
      .enum(['0', '1'])
      .default('0')
      .transform((v) => v === '1'),
    // With the fake on: a JSON file of feature to answer, in place of its built-in answers.
    RUNVEY_AI_FAKE_SCRIPT: z.string().min(1).optional(),
    NODE_ENV: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.RUNVEY_AI_FAKE && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['RUNVEY_AI_FAKE'],
        message: "The fake AI provider can't be used in production",
      });
    }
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

export function netPolicyFrom(env: Env): NetPolicy {
  return {
    blockPrivateNetworks: env.RUNVEY_BLOCK_PRIVATE_NETWORKS,
    allowedPrivateHosts: env.RUNVEY_ALLOWED_PRIVATE_HOSTS,
    maxResponseBytes: Math.round(env.RUNVEY_MAX_RESPONSE_MB * 1024 * 1024),
  };
}

export type RunSettings = {
  maxSteps: number;
  maxDepth: number;
  maxSeconds: number;
  maxConcurrent: number;
  historyLimit: number;
  maxStoredBytes: number;
};

export function runSettingsFrom(env: Env): RunSettings {
  return {
    maxSteps: env.RUNVEY_RUN_MAX_STEPS,
    maxDepth: env.RUNVEY_RUN_MAX_DEPTH,
    maxSeconds: env.RUNVEY_RUN_MAX_SECONDS,
    maxConcurrent: env.RUNVEY_MAX_CONCURRENT_RUNS,
    historyLimit: env.RUNVEY_RUN_HISTORY_LIMIT,
    maxStoredBytes: env.RUNVEY_RUN_MAX_STORED_MB * 1024 * 1024,
  };
}

export type BrowserSettings = {
  sandbox: 'auto' | 'on' | 'off';
  maxSessions: number;
  timeoutMs: number;
};

export function browserSettingsFrom(env: Env): BrowserSettings {
  return {
    sandbox: env.RUNVEY_BROWSER_SANDBOX,
    maxSessions: env.RUNVEY_MAX_BROWSER_SESSIONS,
    timeoutMs: env.RUNVEY_BROWSER_TIMEOUT_MS,
  };
}

export function keyOptionsFrom(env: Env): KeyOptions {
  const opts: KeyOptions = {
    previous: env.RUNVEY_ENCRYPTION_KEY_PREV,
    dataDir: env.RUNVEY_DATA_DIR,
  };
  if (env.RUNVEY_ENCRYPTION_KEY_FILE) opts.keyFile = env.RUNVEY_ENCRYPTION_KEY_FILE;
  if (env.RUNVEY_ENCRYPTION_KEY) opts.key = env.RUNVEY_ENCRYPTION_KEY;
  return opts;
}

export type SmtpSettings = {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  auth?: { user: string; pass: string };
};

// Undefined when email isn't set up. The password file is read once, here; its value is never logged.
export function smtpSettingsFrom(env: Env): SmtpSettings | undefined {
  if (!env.RUNVEY_SMTP_HOST || !env.RUNVEY_SMTP_FROM) return undefined;
  const pass =
    env.RUNVEY_SMTP_PASSWORD ??
    (env.RUNVEY_SMTP_PASSWORD_FILE
      ? readFileSync(env.RUNVEY_SMTP_PASSWORD_FILE, 'utf8').trim()
      : undefined);
  return {
    host: env.RUNVEY_SMTP_HOST,
    port: env.RUNVEY_SMTP_PORT,
    secure: env.RUNVEY_SMTP_SECURE ?? env.RUNVEY_SMTP_PORT === 465,
    from: env.RUNVEY_SMTP_FROM,
    ...(env.RUNVEY_SMTP_USER && pass !== undefined
      ? { auth: { user: env.RUNVEY_SMTP_USER, pass } }
      : {}),
  };
}
