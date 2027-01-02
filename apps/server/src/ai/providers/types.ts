import type { AiErrorCode, AiFeature, AiModelInfo } from '@runvey/contracts';

export type AiCallInput = {
  model: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
  // A JSON Schema the answer must match (structured output), from providerJsonSchema.
  schema?: Record<string, unknown>;
  // Which feature is calling: the fake provider picks its script by it; real providers ignore it.
  feature?: AiFeature;
  signal?: AbortSignal;
};

// inputTokens counts every input token, cached or not; cachedInputTokens is the cached part.
export type AiCallResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
};

export type AiStreamEvent = { delta: string } | { done: AiCallResult };

export interface AiProviderClient {
  // Streams internally (long answers don't hit request timeouts) and returns the final text.
  complete(input: AiCallInput): Promise<AiCallResult>;
  stream(input: AiCallInput): AsyncIterable<AiStreamEvent>;
  listModels(): Promise<AiModelInfo[]>;
}

// Every failure an adapter reports. The message is for logs and never holds the API key.
export class AiCallError extends Error {
  readonly code: AiErrorCode;
  readonly status: number | undefined;

  constructor(code: AiErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'AiCallError';
    this.code = code;
    this.status = status;
  }
}

export type Timeouts = { idleMs: number; totalMs: number };
// ai_timeout after 30 s with no bytes, or 300 s in all.
export const DEFAULT_TIMEOUTS: Timeouts = { idleMs: 30_000, totalMs: 300_000 };
