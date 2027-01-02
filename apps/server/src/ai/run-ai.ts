import { AI_EFFORT, type AiFeature, providerJsonSchema } from '@runvey/contracts';
import type { z } from 'zod';
import type { Db } from '../db/client.ts';
import { AiUsageRepository } from '../repositories/ai-usage-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import type { KnownSecrets } from '../security/known-secrets.ts';
import type { AiSettingsService } from '../services/ai-settings-service.ts';
import { aiError } from './errors.ts';
import { parseAnswer } from './json-output.ts';
import {
  AiCallError,
  type AiCallInput,
  type AiCallResult,
  type AiProviderClient,
} from './providers/types.ts';
import { redactPrompt } from './redact-prompt.ts';
import { workspaceSecrets } from './workspace-secrets.ts';

// max_tokens: actions answer with one bounded JSON object; chat may run long.
export const MAX_TOKENS = { action: 16_000, chat: 64_000 };

export type RunAiOptions<T> = {
  workspaceId: string;
  userId: string | null;
  feature: AiFeature;
  system: string;
  // Built by the caller from untrusted() blocks, each already bounded.
  context: string;
  schema?: z.ZodType<T>;
  signal?: AbortSignal;
  // From prepare(), when the caller already gated and redacted (to key a cache on the result).
  prepared?: PreparedCall;
};
export type AiUsage = { inputTokens: number; outputTokens: number };
export type RunAiResult<T> = {
  value: T | string;
  usage: AiUsage;
  warnings: string[];
  model: string;
};

export type PreparedCall = {
  client: AiProviderClient;
  providerId: string;
  model: string;
  system: string;
  redact: (text: string) => string;
};

export type AiRunnerDeps = {
  db: Db;
  keyring: Keyring;
  settings: AiSettingsService;
  // The workspace's secret values; read from its environments and sources when omitted.
  secrets?: (workspaceId: string) => Promise<KnownSecrets>;
};

const REPAIR = (problem: string) =>
  `That answer didn't match the required JSON schema:\n${problem}\n` +
  'Reply with only the corrected JSON object.';

// The one path every AI call takes: gate → build → redact (last, on the final text) → call →
// parse and validate (one repair retry) → record usage, whatever the outcome.
export class AiRunner {
  private readonly deps: AiRunnerDeps;
  private readonly usage: AiUsageRepository;

  constructor(deps: AiRunnerDeps) {
    this.deps = deps;
    this.usage = new AiUsageRepository(deps.db);
  }

  // The gate and the redactor, for callers that drive the provider themselves (chat).
  // extraSecrets: values only this call knows are secret (a recording's typed passwords).
  async prepare(
    workspaceId: string,
    system: string,
    extraSecrets: Iterable<string> = [],
  ): Promise<PreparedCall> {
    const { row, client } = await this.deps.settings.providerFor(workspaceId);
    const known = await (this.deps.secrets?.(workspaceId) ??
      workspaceSecrets(this.deps.db, this.deps.keyring, workspaceId));
    known.registerDeclared(extraSecrets);
    const redact = (text: string) => redactPrompt(text, known);
    return { client, providerId: row.id, model: row.model, system: redact(system), redact };
  }

  async record(
    call: {
      workspaceId: string;
      userId: string | null;
      feature: AiFeature;
      providerId: string;
      model: string;
    },
    status: string,
    startedAt: number,
    result?: AiCallResult,
  ): Promise<void> {
    await this.usage.record({
      workspaceId: call.workspaceId,
      userId: call.userId,
      feature: call.feature,
      providerId: call.providerId,
      model: call.model,
      inputTokens: result?.inputTokens ?? 0,
      outputTokens: result?.outputTokens ?? 0,
      cachedInputTokens: result?.cachedInputTokens ?? 0,
      status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }

  async run<T>(opts: RunAiOptions<T>): Promise<RunAiResult<T>> {
    const prepared = opts.prepared ?? (await this.prepare(opts.workspaceId, opts.system));
    const call = { ...opts, providerId: prepared.providerId, model: prepared.model };
    const context = prepared.redact(opts.context);
    const schema = opts.schema ? providerJsonSchema(opts.schema) : undefined;
    const base: Omit<AiCallInput, 'messages'> = {
      model: prepared.model,
      system: prepared.system,
      effort: AI_EFFORT[opts.feature],
      maxTokens: opts.feature === 'chat' ? MAX_TOKENS.chat : MAX_TOKENS.action,
      feature: opts.feature,
      ...(schema ? { schema } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    const usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
    const attempt = async (messages: AiCallInput['messages']) => {
      const startedAt = performance.now();
      try {
        const out = await prepared.client.complete({ ...base, messages });
        usage.inputTokens += out.inputTokens;
        usage.outputTokens += out.outputTokens;
        return { out, startedAt };
      } catch (err) {
        if (err instanceof AiCallError) await this.record(call, err.code, startedAt);
        throw err;
      }
    };

    const first: AiCallInput['messages'] = [{ role: 'user', content: context }];
    const one = await attempt(first);
    if (!opts.schema) {
      await this.record(call, 'ok', one.startedAt, one.out);
      return { value: one.out.text, usage, warnings: [], model: prepared.model };
    }
    const parsed = parseAnswer(one.out.text, opts.schema, schema);
    await this.record(call, parsed.ok ? 'ok' : 'ai_bad_output', one.startedAt, one.out);
    if (parsed.ok) return { value: parsed.value, usage, warnings: [], model: prepared.model };

    const two = await attempt([
      ...first,
      { role: 'assistant', content: prepared.redact(one.out.text) },
      { role: 'user', content: REPAIR(parsed.problem) },
    ]);
    const repaired = parseAnswer(two.out.text, opts.schema, schema);
    await this.record(call, repaired.ok ? 'ok' : 'ai_bad_output', two.startedAt, two.out);
    if (!repaired.ok) throw aiError('ai_bad_output');
    return { value: repaired.value, usage, warnings: [], model: prepared.model };
  }
}
