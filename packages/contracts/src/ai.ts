import { z } from 'zod';
import { BrowserAction } from './browser.ts';
import { Assertion, RequestSpec } from './tests.ts';

// AI in the task (M4b): providers an instance admin adds, the proposals each action returns, the
// chat's stream, and the errors every AI call can end in.

const Id = z.string().min(1).max(100);

export const AiPreset = z.enum([
  'anthropic',
  'openai',
  'gemini',
  'openrouter',
  'ollama',
  'omniroute',
  'custom',
]);
export type AiPreset = z.infer<typeof AiPreset>;
export const AiAdapter = z.enum(['anthropic', 'openai-compatible']);
export type AiAdapter = z.infer<typeof AiAdapter>;

export const PRESETS: Record<
  AiPreset,
  { adapter: AiAdapter; baseUrl: string; keyRequired: boolean; label: string }
> = {
  anthropic: {
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    keyRequired: true,
    label: 'Anthropic (Claude)',
  },
  openai: {
    adapter: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    keyRequired: true,
    label: 'OpenAI',
  },
  gemini: {
    adapter: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyRequired: true,
    label: 'Google Gemini',
  },
  openrouter: {
    adapter: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyRequired: true,
    label: 'OpenRouter',
  },
  ollama: {
    adapter: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    keyRequired: false,
    label: 'Ollama',
  },
  omniroute: { adapter: 'openai-compatible', baseUrl: '', keyRequired: false, label: 'OmniRoute' },
  custom: {
    adapter: 'openai-compatible',
    baseUrl: '',
    keyRequired: false,
    label: 'Custom, OpenAI-compatible',
  },
};

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

const Label = z.string().trim().min(1, 'Enter a name.').max(80);
const ModelName = z.string().trim().min(1, 'Pick a model.').max(200);
const BaseUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), 'Enter an http(s) URL.');
const ApiKey = z.string().trim().min(1).max(4000);

export const AiProvider = z
  .object({
    id: Id,
    preset: AiPreset,
    label: z.string(),
    baseUrl: z.string(),
    hasKey: z.boolean(),
    model: z.string(),
    enabled: z.boolean(),
    isDefault: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'AiProvider' });
export type AiProvider = z.infer<typeof AiProvider>;
export const AiProviderList = z
  .object({ providers: z.array(AiProvider) })
  .meta({ id: 'AiProviderList' });
export type AiProviderList = z.infer<typeof AiProviderList>;

export const CreateAiProviderRequest = z
  .object({
    preset: AiPreset,
    label: Label,
    baseUrl: BaseUrl.optional(),
    apiKey: ApiKey.optional(),
    model: ModelName,
    enabled: z.boolean().default(true),
    isDefault: z.boolean().optional(),
  })
  .superRefine((r, ctx) => {
    if (PRESETS[r.preset].keyRequired && !r.apiKey) {
      ctx.addIssue({ code: 'custom', path: ['apiKey'], message: 'Enter the API key.' });
    }
    if (PRESETS[r.preset].baseUrl === '' && !r.baseUrl) {
      ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: 'Enter the base URL.' });
    }
  })
  .meta({ id: 'CreateAiProviderRequest' });
export type CreateAiProviderRequest = z.infer<typeof CreateAiProviderRequest>;

export const UpdateAiProviderRequest = z
  .object({
    label: Label.optional(),
    baseUrl: BaseUrl.optional(),
    // null clears the stored key.
    apiKey: ApiKey.nullable().optional(),
    model: ModelName.optional(),
    enabled: z.boolean().optional(),
    isDefault: z.literal(true).optional(),
  })
  .meta({ id: 'UpdateAiProviderRequest' });
export type UpdateAiProviderRequest = z.infer<typeof UpdateAiProviderRequest>;

export const AiProviderTestRequest = z
  .object({ prompt: z.string().trim().min(1, 'Enter a message.').max(2000) })
  .meta({ id: 'AiProviderTestRequest' });
export type AiProviderTestRequest = z.infer<typeof AiProviderTestRequest>;
export const AiProviderTestResult = z
  .object({
    reply: z.string(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
  })
  .meta({ id: 'AiProviderTestResult' });
export type AiProviderTestResult = z.infer<typeof AiProviderTestResult>;
// One model a provider lists, with what the provider reports about it (null: not reported).
export const AiModelInfo = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    contextWindow: z.number().int().positive().nullable(),
    maxOutput: z.number().int().positive().nullable(),
    // US dollars per million tokens; "free" (local, or priced at zero); "paid" without numbers.
    price: z
      .union([
        z.object({
          inputPerMTok: z.number().nonnegative(),
          outputPerMTok: z.number().nonnegative(),
        }),
        z.literal('free'),
        z.literal('paid'),
      ])
      .nullable(),
    // What it takes in; empty when the provider doesn't say.
    inputs: z.array(z.enum(['text', 'image', 'audio', 'video', 'file'])),
    // Size and quantization for local models, like "14.8B · Q4_K_M".
    details: z.string().nullable(),
    // What it makes: only a chat model can answer Runvey's AI. Null when the provider doesn't say.
    kind: z.enum(['chat', 'embedding', 'image', 'audio', 'other']).nullable(),
    // Whether it can be held to a JSON Schema; null when the provider doesn't say.
    structuredOutput: z.boolean().nullable(),
  })
  .meta({ id: 'AiModelInfo' });
export type AiModelInfo = z.infer<typeof AiModelInfo>;
export const AiModelList = z.object({ models: z.array(AiModelInfo) }).meta({ id: 'AiModelList' });
export type AiModelList = z.infer<typeof AiModelList>;

// A provider's settings before they are saved, to list its models or send a test message. When
// editing, providerId lends the saved key if no new one is typed.
export const AiProbeRequest = z
  .object({
    preset: AiPreset,
    baseUrl: BaseUrl.optional(),
    apiKey: ApiKey.optional(),
    providerId: z.string().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (PRESETS[r.preset].baseUrl === '' && !r.baseUrl) {
      ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: 'Enter the base URL.' });
    }
  })
  .meta({ id: 'AiProbeRequest' });
export type AiProbeRequest = z.infer<typeof AiProbeRequest>;
export const AiProbeMessageRequest = z
  .object({
    preset: AiPreset,
    baseUrl: BaseUrl.optional(),
    apiKey: ApiKey.optional(),
    providerId: z.string().min(1).max(100).optional(),
    model: ModelName,
  })
  .strict()
  .meta({ id: 'AiProbeMessageRequest' });
export type AiProbeMessageRequest = z.infer<typeof AiProbeMessageRequest>;

export const AiFeature = z.enum([
  'chat',
  'explain-failure',
  'fix-selector',
  'improve-recording',
  'review-workflow',
  'generate-tests',
  'suggest-assertions',
  'provider-test',
  'help-ask',
  'content-rewrite',
]);
export type AiFeature = z.infer<typeof AiFeature>;
export type AiEffort = 'low' | 'medium' | 'high';
export const AI_EFFORT: Record<AiFeature, AiEffort> = {
  chat: 'low',
  'provider-test': 'low',
  'help-ask': 'low',
  'content-rewrite': 'low',
  'explain-failure': 'medium',
  'fix-selector': 'medium',
  'suggest-assertions': 'medium',
  'review-workflow': 'high',
  'generate-tests': 'high',
  'improve-recording': 'high',
};

export const AiErrorCode = z.enum([
  'ai_not_configured',
  'ai_disabled',
  'ai_quota',
  'ai_refused',
  'ai_provider_error',
  'ai_bad_output',
  'ai_timeout',
]);
export type AiErrorCode = z.infer<typeof AiErrorCode>;
// ai_provider_error's {status} is filled in by the server.
export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  ai_not_configured: "AI isn't set up. An instance admin can add a provider in Settings → AI.",
  ai_disabled: 'AI is turned off for this workspace.',
  ai_quota: 'This workspace has used its AI allowance for the month.',
  ai_refused: 'The model declined this request.',
  ai_provider_error: 'The AI provider returned an error: {status}.',
  ai_bad_output: "The AI's answer couldn't be used. Try again.",
  ai_timeout: "The AI provider didn't answer in time.",
};

export const AiStatus = z
  .object({
    available: z.boolean(),
    reason: z.enum(['ok', 'not_configured', 'disabled', 'quota']),
    provider: z.object({ label: z.string(), model: z.string() }).optional(),
  })
  .meta({ id: 'AiStatus' });
export type AiStatus = z.infer<typeof AiStatus>;

export const WorkspaceAiSettings = z
  .object({ enabled: z.boolean(), monthlyTokenCap: z.number().int().positive().nullable() })
  .meta({ id: 'WorkspaceAiSettings' });
export type WorkspaceAiSettings = z.infer<typeof WorkspaceAiSettings>;
export const UpdateWorkspaceAiSettingsRequest = z
  .object({ enabled: z.boolean() })
  .meta({ id: 'UpdateWorkspaceAiSettingsRequest' });
export const UpdateWorkspaceAiCapRequest = z
  .object({ monthlyTokenCap: z.number().int().positive().max(2_000_000_000).nullable() })
  .meta({ id: 'UpdateWorkspaceAiCapRequest' });

const Tokens = z.number().int().nonnegative();
export const AiUsageSummary = z
  .object({
    month: z.string(),
    byFeature: z.array(
      z.object({ feature: AiFeature, calls: Tokens, inputTokens: Tokens, outputTokens: Tokens }),
    ),
    total: z.object({ calls: Tokens, inputTokens: Tokens, outputTokens: Tokens }),
    cap: z.number().int().positive().nullable(),
  })
  .meta({ id: 'AiUsageSummary' });
export type AiUsageSummary = z.infer<typeof AiUsageSummary>;

// --- Proposals: what each action returns. Every one is validated before anyone sees it. ---

const Text = z.string().trim().min(1).max(2000);
const StepId = z.string().min(1).max(100);
const Index = z.number().int().nonnegative().max(10_000);
const Selector = z.string().trim().min(1).max(2000);

export const AiChange = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('assertion'),
      stepId: StepId.nullable(),
      assertion: Assertion,
      replaceIndex: Index.optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal('selector'), stepId: StepId, actionIndex: Index, selector: Selector })
    .strict(),
  z
    .object({
      kind: z.literal('timeout'),
      stepId: StepId,
      actionIndex: Index.optional(),
      timeoutMs: z.number().int().min(100).max(300_000),
    })
    .strict(),
]);
export type AiChange = z.infer<typeof AiChange>;

export const ExplainProposal = z
  .object({
    summary: z.string().trim().min(1).max(4000),
    category: z.enum(['test', 'app', 'environment', 'flaky', 'unknown']),
    evidence: z.array(Text).max(8),
    fixes: z.array(z.object({ description: Text, change: AiChange.optional() }).strict()).max(5),
  })
  .strict()
  .meta({ id: 'ExplainProposal' });
export type ExplainProposal = z.infer<typeof ExplainProposal>;

export const FixSelectorProposal = z
  .object({
    candidates: z
      .array(z.object({ selector: Selector, reason: Text }).strict())
      .min(1)
      .max(3),
  })
  .strict()
  .meta({ id: 'FixSelectorProposal' });
export type FixSelectorProposal = z.infer<typeof FixSelectorProposal>;

// Waits stand in for checks: the recorder's checks are "this appears" or "this response came".
const AddedAction = z.union([
  z.object({ type: z.literal('waitForSelector'), selector: Selector }).strict(),
  z
    .object({ type: z.literal('waitForResponse'), urlContains: z.string().min(1).max(2000) })
    .strict(),
  z
    .object({ type: z.literal('waitForTimeout'), ms: z.number().int().min(50).max(60_000) })
    .strict(),
]);
const Indexes = z.array(Index).min(1).max(50);
export const ImproveEdit = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('remove'), indexes: Indexes, why: Text }).strict(),
  z.object({ kind: z.literal('merge'), indexes: Indexes, why: Text }).strict(),
  z
    .object({ kind: z.literal('replace-selector'), index: Index, selector: Selector, why: Text })
    .strict(),
  z
    .object({ kind: z.literal('add-action'), after: Index, action: AddedAction, why: Text })
    .strict(),
]);
export type ImproveEdit = z.infer<typeof ImproveEdit>;
export const ImproveRecordingProposal = z
  .object({ edits: z.array(ImproveEdit).max(20) })
  .strict()
  .meta({ id: 'ImproveRecordingProposal' });
export type ImproveRecordingProposal = z.infer<typeof ImproveRecordingProposal>;

export const ReviewProposal = z
  .object({
    findings: z
      .array(
        z
          .object({
            severity: z.enum(['info', 'warn', 'error']),
            stepId: StepId.nullable(),
            message: Text,
            change: AiChange.optional(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict()
  .meta({ id: 'ReviewProposal' });
export type ReviewProposal = z.infer<typeof ReviewProposal>;

export const GenerateTestsProposal = z
  .object({
    drafts: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(200),
            request: RequestSpec,
            assertions: z.array(Assertion).max(20),
          })
          .strict(),
      )
      .min(1)
      .max(6),
  })
  .strict()
  .meta({ id: 'GenerateTestsProposal' });
export type GenerateTestsProposal = z.infer<typeof GenerateTestsProposal>;

export const SuggestAssertionsProposal = z
  .object({
    assertions: z.array(z.object({ assertion: Assertion, reason: Text }).strict()).max(10),
  })
  .strict()
  .meta({ id: 'SuggestAssertionsProposal' });
export type SuggestAssertionsProposal = z.infer<typeof SuggestAssertionsProposal>;

// The JSON Schema of an answer: the input side (defaults optional), and every object with named
// properties closed. A map (z.record) keeps its value schema; the server turns this into each
// provider's stricter form.
export function providerJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  const close = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const n of node) close(n);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    if (o.type === 'object' && o.properties) o.additionalProperties = false;
    for (const v of Object.values(o)) close(v);
  };
  close(json);
  delete json.$schema;
  return json;
}

// --- Actions ---

const Fresh = z.boolean().optional();
export const AiActionRequest = z
  .discriminatedUnion('action', [
    z.object({
      action: z.literal('explain-failure'),
      subject: z.object({ runId: Id, stepIndex: Index }).strict(),
      fresh: Fresh,
    }),
    z.object({
      action: z.literal('fix-selector'),
      // parentIndex: for a step of a nested workflow, the run's step that ran that workflow.
      subject: z
        .object({ runId: Id, parentIndex: Index.optional(), stepIndex: Index, actionIndex: Index })
        .strict(),
      fresh: Fresh,
    }),
    z.object({
      action: z.literal('improve-recording'),
      subject: z
        .object({ recordingId: Id, actions: z.array(BrowserAction).min(1).max(500) })
        .strict(),
      fresh: Fresh,
    }),
    z.object({
      action: z.literal('review-workflow'),
      subject: z.object({ workflowId: Id, version: z.number().int().positive() }).strict(),
      fresh: Fresh,
    }),
    z.object({
      action: z.literal('generate-tests'),
      subject: z.object({ apiId: Id, operationId: z.string().min(1).max(500) }).strict(),
      fresh: Fresh,
    }),
    z.object({
      action: z.literal('suggest-assertions'),
      subject: z
        .object({
          stepRef: z.object({ testId: Id, stepId: StepId.nullable() }).strict(),
          runId: Id.optional(),
        })
        .strict(),
      fresh: Fresh,
    }),
  ])
  .meta({ id: 'AiActionRequest' });
export type AiActionRequest = z.infer<typeof AiActionRequest>;
export const AiActionName = z.enum([
  'explain-failure',
  'fix-selector',
  'improve-recording',
  'review-workflow',
  'generate-tests',
  'suggest-assertions',
]);
export type AiActionName = z.infer<typeof AiActionName>;

export const AI_PROPOSALS = {
  'explain-failure': ExplainProposal,
  'fix-selector': FixSelectorProposal,
  'improve-recording': ImproveRecordingProposal,
  'review-workflow': ReviewProposal,
  'generate-tests': GenerateTestsProposal,
  'suggest-assertions': SuggestAssertionsProposal,
} as const;
export type AiProposalFor<A extends AiActionName> = z.infer<(typeof AI_PROPOSALS)[A]>;

export const AiActionResponse = z
  .object({
    resultId: Id,
    feature: AiFeature,
    proposal: z.unknown(),
    warnings: z.array(z.string()),
    usage: z.object({ inputTokens: Tokens, outputTokens: Tokens }),
    cached: z.boolean(),
    model: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: 'AiActionResponse' });
export type AiActionResponse = z.infer<typeof AiActionResponse>;

// --- Chat ---

export const AiSubject = z
  .object({ kind: z.enum(['run', 'test', 'workflow', 'suite', 'api', 'schedule']), id: Id })
  .meta({ id: 'AiSubject' });
export type AiSubject = z.infer<typeof AiSubject>;

export const ChatRequest = z
  .object({
    conversationId: Id.optional(),
    // null: no page, even in a conversation that started on one. Left out: the conversation's.
    subject: AiSubject.nullable().optional(),
    message: z.string().trim().min(1, 'Type a message.').max(8000),
  })
  .meta({ id: 'ChatRequest' });
export type ChatRequest = z.infer<typeof ChatRequest>;

export type ChatEvent =
  | { event: 'delta'; data: { text: string } }
  | {
      event: 'done';
      data: {
        conversationId: string;
        messageId: string;
        usage: { inputTokens: number; outputTokens: number };
      };
    }
  | { event: 'error'; data: { code: AiErrorCode; message: string } };

export const AiMessage = z
  .object({
    id: Id,
    role: z.enum(['user', 'assistant']),
    content: z.string(),
    partial: z.boolean(),
    createdAt: z.string(),
  })
  .meta({ id: 'AiMessage' });
export type AiMessage = z.infer<typeof AiMessage>;
export const AiConversation = z
  .object({ id: Id, title: z.string(), subject: AiSubject.optional(), updatedAt: z.string() })
  .meta({ id: 'AiConversation' });
export type AiConversation = z.infer<typeof AiConversation>;
export const AiConversationList = z
  .object({ conversations: z.array(AiConversation) })
  .meta({ id: 'AiConversationList' });
export type AiConversationList = z.infer<typeof AiConversationList>;
export const AiConversationDetail = AiConversation.extend({
  messages: z.array(AiMessage),
}).meta({ id: 'AiConversationDetail' });
export type AiConversationDetail = z.infer<typeof AiConversationDetail>;
