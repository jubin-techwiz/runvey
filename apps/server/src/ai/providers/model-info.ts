import type { AiModelInfo } from '@runvey/contracts';

type Raw = Record<string, unknown>;
const INPUTS = ['text', 'image', 'audio', 'video', 'file'] as const;
type Input = (typeof INPUTS)[number];

const obj = (v: unknown): Raw => (typeof v === 'object' && v !== null ? (v as Raw) : {});
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
const inputsOf = (v: unknown): Input[] =>
  Array.isArray(v) ? INPUTS.filter((i) => v.includes(i)) : [];

// Dollars per token as a string (OpenRouter) to dollars per million, rounded to a cent's hundredth.
const perMillion = (v: unknown) => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 10_000) / 10_000 : null;
};

// One entry of an OpenAI-compatible /models list. OpenRouter adds name, context, price and
// inputs; plain servers give the id alone.
export function fromOpenAiModel(raw: unknown): AiModelInfo {
  const m = obj(raw);
  const pricing = obj(m.pricing);
  const input = perMillion(pricing.prompt);
  const output = perMillion(pricing.completion);
  return {
    id: String(m.id ?? ''),
    name: str(m.name),
    contextWindow: count(m.context_length),
    maxOutput: count(obj(m.top_provider).max_completion_tokens),
    price:
      input === null || output === null
        ? null
        : input === 0 && output === 0
          ? 'free'
          : { inputPerMTok: input, outputPerMTok: output },
    inputs: inputsOf(obj(m.architecture).input_modalities),
    details: null,
  };
}

// A local Ollama model: free, with its size and quantization (/api/tags) and its context
// length (/api/show) when the server reports them.
export function withOllamaDetails(
  info: AiModelInfo,
  tag: unknown,
  contextLength: number | null,
): AiModelInfo {
  const d = obj(obj(tag).details);
  const details = [str(d.parameter_size), str(d.quantization_level)].filter(Boolean).join(' · ');
  return {
    ...info,
    price: 'free',
    contextWindow: contextLength ?? info.contextWindow,
    details: details || null,
  };
}

// One entry of Anthropic's Models API. It reports limits and capabilities, not prices.
export function fromAnthropicModel(raw: unknown): AiModelInfo {
  const m = obj(raw);
  const image = obj(obj(obj(m.capabilities).image_input)).supported === true;
  return {
    id: String(m.id ?? ''),
    name: str(m.display_name),
    contextWindow: count(m.max_input_tokens),
    maxOutput: count(m.max_tokens),
    price: 'paid',
    inputs: image ? ['text', 'image'] : ['text'],
    details: null,
  };
}
