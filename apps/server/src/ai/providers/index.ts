import type { DecryptedAiProvider } from '../../repositories/ai-provider-repository.ts';
import { AnthropicProvider } from './anthropic.ts';
import { OpenAiCompatibleProvider } from './openai-compatible.ts';
import { type AiProviderClient, DEFAULT_TIMEOUTS, type Timeouts } from './types.ts';

// The client for a stored provider. fetch is the guarded fetch in the server; tests pass their own.
export function createProviderClient(
  row: DecryptedAiProvider,
  fetchFn: typeof fetch,
  timeouts: Timeouts = DEFAULT_TIMEOUTS,
): AiProviderClient {
  return row.adapter === 'anthropic'
    ? new AnthropicProvider(row, fetchFn, timeouts)
    : new OpenAiCompatibleProvider(row, fetchFn, timeouts);
}

export { FakeProvider } from './fake.ts';
export * from './types.ts';
