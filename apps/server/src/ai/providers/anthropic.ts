import Anthropic from '@anthropic-ai/sdk';
import { type AiModelInfo, PRESETS } from '@runvey/contracts';
import type { DecryptedAiProvider } from '../../repositories/ai-provider-repository.ts';
import { trimTrailingSlashes } from '../../util/text.ts';
import { strictJsonSchema } from '../structured-output.ts';
import { CallGuard } from './call-guard.ts';
import { fromAnthropicModel } from './model-info.ts';
import {
  AiCallError,
  type AiCallInput,
  type AiCallResult,
  type AiProviderClient,
  type AiStreamEvent,
  type Timeouts,
} from './types.ts';

// Models the Claude API can fall back from when its safety classifiers decline a request.
export const FALLBACK_MODELS = [
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
];
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const trimSlash = trimTrailingSlashes;

type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};
type Block = { type: string; text?: string };
type FinalMessage = { content: Block[]; stop_reason: string | null; usage: Usage };
type StreamEvent = {
  type: string;
  content_block?: { type: string };
  delta?: { type: string; text?: string };
};
type MessageStream = AsyncIterable<StreamEvent> & { finalMessage(): Promise<FinalMessage> };

// The Claude Messages API, through the official SDK. Requests follow Claude's current rules:
// adaptive thinking is left to the model (no thinking parameter), no sampling parameters, no
// prefill, no forced tool choice; depth is set with output_config.effort.
export class AnthropicProvider implements AiProviderClient {
  private readonly row: DecryptedAiProvider;
  private readonly fetch: typeof fetch;
  private readonly timeouts: Timeouts;

  constructor(row: DecryptedAiProvider, fetchFn: typeof fetch, timeouts: Timeouts) {
    this.row = row;
    this.fetch = fetchFn;
    this.timeouts = timeouts;
  }

  private sdk(guard: CallGuard) {
    return new Anthropic({
      apiKey: this.row.apiKey ?? '',
      baseURL: this.row.baseUrl || PRESETS.anthropic.baseUrl,
      fetch: guard.wrap(this.fetch),
      maxRetries: 2,
      timeout: this.timeouts.totalMs,
    });
  }

  private usesFallback(model: string): boolean {
    const base = trimSlash(this.row.baseUrl || PRESETS.anthropic.baseUrl);
    return base === trimSlash(PRESETS.anthropic.baseUrl) && FALLBACK_MODELS.includes(model);
  }

  private open(client: Anthropic, input: AiCallInput, guard: CallGuard): MessageStream {
    if (input.messages.at(-1)?.role !== 'user') {
      throw new Error('The last message must be the user’s: Claude takes no prefill.');
    }
    const params = {
      model: input.model,
      max_tokens: input.maxTokens,
      system: [
        {
          type: 'text' as const,
          text: input.system,
          cache_control: { type: 'ephemeral' as const },
        },
      ],
      messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
      output_config: {
        effort: input.effort,
        ...(input.schema
          ? { format: { type: 'json_schema' as const, schema: strictJsonSchema(input.schema) } }
          : {}),
      },
    };
    const options = { signal: guard.signal };
    if (this.usesFallback(input.model)) {
      return client.beta.messages.stream(
        { ...params, betas: [FALLBACK_BETA], fallbacks: 'default' },
        options,
      ) as unknown as MessageStream;
    }
    return client.messages.stream(params, options) as unknown as MessageStream;
  }

  private result(final: FinalMessage): AiCallResult {
    if (final.stop_reason === 'refusal') {
      throw new AiCallError('ai_refused', 'The model declined this request.');
    }
    // After a server-side fallback, the declined partial comes before the last fallback block.
    const lastSwitch = final.content.map((b) => b.type).lastIndexOf('fallback');
    const text = final.content
      .slice(lastSwitch + 1)
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
    const u = final.usage;
    const cached = u.cache_read_input_tokens ?? 0;
    return {
      text,
      inputTokens: (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
      cachedInputTokens: cached,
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
      const stream = this.open(this.sdk(guard), input, guard);
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
          yield { delta: ev.delta.text };
        }
      }
      yield { done: this.result(await stream.finalMessage()) };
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
      for await (const m of this.sdk(guard).models.list({ limit: 100 })) {
        models.push(fromAnthropicModel(m));
        if (models.length >= 200) break;
      }
      return models.sort((a, b) => a.id.localeCompare(b.id));
    } catch (err) {
      throw guard.toError(err, this.row.apiKey);
    } finally {
      guard.done();
    }
  }
}
