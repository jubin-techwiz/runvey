import { describe, expect, it } from 'vitest';
import {
  fromAnthropicModel,
  fromOpenAiModel,
  withOllamaDetails,
} from '../../src/ai/providers/model-info.ts';

describe('model details from each provider', () => {
  it('OpenRouter: name, context, output, price per million and inputs', () => {
    expect(
      fromOpenAiModel({
        id: 'anthropic/claude-opus-4.8',
        name: 'Anthropic: Claude Opus 4.8',
        context_length: 1_000_000,
        pricing: { prompt: '0.000005', completion: '0.000025' },
        architecture: { input_modalities: ['text', 'image'] },
        top_provider: { max_completion_tokens: 128_000 },
      }),
    ).toEqual({
      id: 'anthropic/claude-opus-4.8',
      name: 'Anthropic: Claude Opus 4.8',
      contextWindow: 1_000_000,
      maxOutput: 128_000,
      price: { inputPerMTok: 5, outputPerMTok: 25 },
      inputs: ['text', 'image'],
      details: null,
    });
  });

  it('a model priced at zero is free', () => {
    const m = fromOpenAiModel({ id: 'x:free', pricing: { prompt: '0', completion: '0' } });
    expect(m.price).toBe('free');
  });

  it('a plain OpenAI-compatible list gives only the id', () => {
    expect(fromOpenAiModel({ id: 'gpt-x', object: 'model', owned_by: 'openai' })).toEqual({
      id: 'gpt-x',
      name: null,
      contextWindow: null,
      maxOutput: null,
      price: null,
      inputs: [],
      details: null,
    });
  });

  it('Ollama: free, with size, quantization and context from the local server', () => {
    const m = withOllamaDetails(
      fromOpenAiModel({ id: 'qwen3:14b' }),
      { details: { parameter_size: '14.8B', quantization_level: 'Q4_K_M', family: 'qwen3' } },
      40_960,
    );
    expect(m).toMatchObject({
      id: 'qwen3:14b',
      price: 'free',
      contextWindow: 40_960,
      details: '14.8B · Q4_K_M',
    });
  });

  it("Ollama cloud models run on Ollama's servers: not free, and said so", () => {
    const m = withOllamaDetails(
      fromOpenAiModel({ id: 'gpt-oss:120b-cloud' }),
      {
        remote_host: 'https://ollama.com:443',
        details: { parameter_size: '116.8B', quantization_level: 'MXFP4', context_length: 131_072 },
      },
      null,
    );
    expect(m).toMatchObject({
      price: null,
      contextWindow: 131_072,
      details: '116.8B · MXFP4 · Runs on ollama.com',
    });
  });

  it('Anthropic: display name, limits and image input; priced, with no numbers', () => {
    expect(
      fromAnthropicModel({
        id: 'claude-opus-4-8',
        display_name: 'Claude Opus 4.8',
        max_input_tokens: 1_000_000,
        max_tokens: 128_000,
        capabilities: { image_input: { supported: true } },
      }),
    ).toEqual({
      id: 'claude-opus-4-8',
      name: 'Claude Opus 4.8',
      contextWindow: 1_000_000,
      maxOutput: 128_000,
      price: 'paid',
      inputs: ['text', 'image'],
      details: null,
    });
  });
});
