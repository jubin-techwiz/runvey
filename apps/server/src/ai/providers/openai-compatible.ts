import type { AiModelInfo } from '@runvey/contracts';
import OpenAI from 'openai';
import type { DecryptedAiProvider } from '../../repositories/ai-provider-repository.ts';
import { strictJsonSchema } from '../structured-output.ts';
import { CallGuard } from './call-guard.ts';
import { fromOpenAiModel, withOllamaDetails } from './model-info.ts';
import {
  AiCallError,
  type AiCallInput,
  type AiCallResult,
  type AiProviderClient,
  type AiStreamEvent,
  type Timeouts,
} from './types.ts';

// Context lengths come from one /api/show call per model, for this many at most.
const OLLAMA_SHOW_LIMIT = 50;

// OpenAI's reasoning models take reasoning_effort and max_completion_tokens.
const REASONING = /^(o\d|gpt-5)/;

type Chunk = {
  choices: {
    delta?: { content?: string | null; refusal?: string | null };
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
  } | null;
};

// Any OpenAI-compatible Chat Completions API (OpenAI, Gemini, OpenRouter, Ollama, OmniRoute,
// custom), through the official SDK.
export class OpenAiCompatibleProvider implements AiProviderClient {
  private readonly row: DecryptedAiProvider;
  private readonly fetch: typeof fetch;
  private readonly timeouts: Timeouts;

  constructor(row: DecryptedAiProvider, fetchFn: typeof fetch, timeouts: Timeouts) {
    this.row = row;
    this.fetch = fetchFn;
    this.timeouts = timeouts;
  }

  private sdk(guard: CallGuard) {
    return new OpenAI({
      // Local servers need no key; the SDK wants a value anyway.
      apiKey: this.row.apiKey ?? 'none',
      baseURL: this.row.baseUrl,
      fetch: guard.wrap(this.fetch),
      maxRetries: 2,
      timeout: this.timeouts.totalMs,
    });
  }

  private body(input: AiCallInput) {
    const reasoning = REASONING.test(input.model);
    // Ollama's structured output is unreliable across models, so it gets the schema in the prompt.
    const promptOnly = input.schema !== undefined && this.row.preset === 'ollama';
    const system = promptOnly
      ? `${input.system}\n\nAnswer with one JSON object, and nothing else, that matches this JSON Schema:\n${JSON.stringify(input.schema)}`
      : input.system;
    return {
      model: input.model,
      messages: [
        { role: 'system' as const, content: system },
        ...input.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      ...(reasoning
        ? { max_completion_tokens: input.maxTokens, reasoning_effort: input.effort }
        : { max_tokens: input.maxTokens }),
      ...(input.schema && !promptOnly
        ? {
            response_format: {
              type: 'json_schema' as const,
              // Strict decoding only where it's known to hold; elsewhere the schema guides and
              // the answer is still checked.
              json_schema: {
                name: 'proposal',
                schema: strictJsonSchema(input.schema),
                strict: this.row.preset === 'openai',
              },
            },
          }
        : {}),
      stream: true as const,
      stream_options: { include_usage: true },
    };
  }

  async complete(input: AiCallInput): Promise<AiCallResult> {
    let done: AiCallResult | undefined;
    for await (const ev of this.stream(input)) if ('done' in ev) done = ev.done;
    if (!done) throw new AiCallError('ai_provider_error', 'The stream ended without a message.');
    return done;
  }

  async *stream(input: AiCallInput): AsyncIterable<AiStreamEvent> {
    const guard = new CallGuard(this.timeouts, input.signal);
    try {
      const stream = (await this.sdk(guard).chat.completions.create(this.body(input), {
        signal: guard.signal,
      })) as unknown as AsyncIterable<Chunk>;
      let text = '';
      let usage: Chunk['usage'] = null;
      let refused = false;
      for await (const chunk of stream) {
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices[0];
        if (!choice) continue;
        if (choice.delta?.refusal || choice.finish_reason === 'content_filter') refused = true;
        const part = choice.delta?.content;
        if (part) {
          text += part;
          yield { delta: part };
        }
      }
      if (refused) throw new AiCallError('ai_refused', 'The model declined this request.');
      const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
      yield {
        done: {
          text,
          inputTokens: usage?.prompt_tokens ?? 0,
          outputTokens: usage?.completion_tokens ?? 0,
          cachedInputTokens: cached,
        },
      };
    } catch (err) {
      throw guard.toError(err, this.row.apiKey);
    } finally {
      guard.done();
    }
  }

  async listModels(): Promise<AiModelInfo[]> {
    const guard = new CallGuard(this.timeouts);
    try {
      const models: AiModelInfo[] = [];
      for await (const m of this.sdk(guard).models.list()) {
        models.push(fromOpenAiModel(m));
        if (models.length >= 500) break;
      }
      models.sort((a, b) => a.id.localeCompare(b.id));
      return this.row.preset === 'ollama' ? await this.ollamaDetails(guard, models) : models;
    } catch (err) {
      throw guard.toError(err, this.row.apiKey);
    } finally {
      guard.done();
    }
  }

  // Ollama's own API adds size, quantization and context length. Best effort: a model keeps
  // what it has when a call fails.
  private async ollamaDetails(guard: CallGuard, models: AiModelInfo[]): Promise<AiModelInfo[]> {
    const origin = this.row.baseUrl.replace(/\/v1\/?$/, '');
    const call = guard.wrap(this.fetch);
    const json = async (path: string, body?: unknown): Promise<unknown> => {
      try {
        const res = await call(`${origin}${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          ...(body === undefined
            ? {}
            : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      }
    };
    const tags = (await json('/api/tags')) as { models?: Array<{ name?: string }> } | null;
    const byName = new Map((tags?.models ?? []).map((t) => [t.name, t]));
    const out: AiModelInfo[] = [];
    let shows = 0;
    for (const m of models) {
      const tag = byName.get(m.id) as
        | { details?: { context_length?: unknown }; capabilities?: unknown }
        | undefined;
      // Newer Ollama versions put the context length in /api/tags; older ones need /api/show.
      const needShow =
        (typeof tag?.details?.context_length !== 'number' || !Array.isArray(tag?.capabilities)) &&
        shows < OLLAMA_SHOW_LIMIT;
      if (needShow) shows++;
      const shown = needShow
        ? ((await json('/api/show', { model: m.id })) as {
            model_info?: Record<string, unknown>;
            capabilities?: unknown;
          } | null)
        : null;
      const key = Object.keys(shown?.model_info ?? {}).find((k) => k.endsWith('.context_length'));
      const ctx = key ? shown?.model_info?.[key] : undefined;
      out.push(
        withOllamaDetails(
          m,
          tag,
          typeof ctx === 'number' ? ctx : null,
          tag?.capabilities ?? shown?.capabilities,
        ),
      );
    }
    return out;
  }
}
