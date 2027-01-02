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

// An Ollama model: its size, quantization and context length (/api/tags, else /api/show). A
// local one is free; a cloud one (remote_host) runs on Ollama's servers, so its price is unknown
// and its prompts leave this network.
export function withOllamaDetails(
  info: AiModelInfo,
  tag: unknown,
  contextLength: number | null,
): AiModelInfo {
  const t = obj(tag);
  const d = obj(t.details);
  const remote = str(t.remote_host);
  let host: string | null = null;
  if (remote) {
    try {
      host = new URL(remote).hostname;
    } catch {
      host = remote;
    }
  }
  const details = [
    str(d.parameter_size),
    str(d.quantization_level),
    host ? `Runs on ${host}` : null,
  ].filter(Boolean);
  return {
    ...info,
    price: host ? null : 'free',
    contextWindow: count(d.context_length) ?? contextLength ?? info.contextWindow,
    details: details.length ? details.join(' · ') : null,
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
