import { afterEach, describe, expect, it } from 'vitest';
import { createProviderClient } from '../../src/ai/providers/index.ts';
import type { AiCallInput } from '../../src/ai/providers/types.ts';
import { strictJsonSchema } from '../../src/ai/structured-output.ts';
import type { DecryptedAiProvider } from '../../src/repositories/ai-provider-repository.ts';
import { type Handler, openaiChunks, startFixture } from './fixture-server.ts';

let fixture: Awaited<ReturnType<typeof startFixture>> | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});
const KEY = [['sk', 'proj'].join('-'), 'o'.repeat(24)].join('-');

async function client(handler: Handler, over: Partial<DecryptedAiProvider> = {}) {
  fixture = await startFixture(handler);
  return createProviderClient(
    {
      id: 'p2',
      preset: 'openai',
      adapter: 'openai-compatible',
      label: 'OpenAI',
      baseUrl: `${fixture.url}/v1`,
      apiKey: KEY,
      model: 'gpt-5.5',
      enabled: true,
      isDefault: false,
      ...over,
    },
    fetch,
  );
}
const input = (over: Partial<AiCallInput> = {}): AiCallInput => ({
  model: 'gpt-5.5',
  system: 'Be brief.',
  messages: [{ role: 'user', content: 'Hi' }],
  effort: 'high',
  maxTokens: 16000,
  ...over,
});
const reply =
  (parts: string[]): Handler =>
  (_r, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const c of openaiChunks(parts)) res.write(`data: ${JSON.stringify(c.data)}\n\n`);
    res.end('data: [DONE]\n\n');
  };
const schema = {
  type: 'object',
  properties: { a: { type: 'number', minimum: 0 }, b: { type: 'string' } },
  required: ['a'],
  additionalProperties: false,
};

describe('OpenAI-compatible adapter', () => {
  it('sends response_format json_schema', async () => {
    const c = await client(reply(['{"a":', '1}']));
    const out = await c.complete(input({ schema }));
    expect(out).toMatchObject({
      text: '{"a":1}',
      inputTokens: 12,
      outputTokens: 3,
      cachedInputTokens: 4,
    });
    const body = fixture?.requests[0]?.body;
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'proposal', schema: strictJsonSchema(schema), strict: true },
    });
    expect(body.response_format.json_schema.schema.required).toEqual(['a', 'b']);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
  });

  it('strict mode only for OpenAI itself: other hosts get the schema as a guide', async () => {
    const c = await client(reply(['{}']), { preset: 'openrouter', model: 'openai/gpt-5.5' });
    await c.complete(input({ model: 'openai/gpt-5.5', schema }));
    const format = fixture?.requests[0]?.body.response_format;
    expect(format.json_schema).toEqual({
      name: 'proposal',
      schema: strictJsonSchema(schema),
      strict: false,
    });
  });

  it('ollama gets no response_format', async () => {
    const c = await client(reply(['{}']), { preset: 'ollama', apiKey: null, model: 'qwen3:14b' });
    await c.complete(input({ model: 'qwen3:14b', schema }));
    const body = fixture?.requests[0]?.body;
    expect(body).not.toHaveProperty('response_format');
    expect(body.messages[0].content).toContain('JSON');
    expect(body.messages[0].content).toContain('"additionalProperties":false');
  });

  it('reasoning_effort only for reasoning models', async () => {
    const c = await client(reply(['x']));
    await c.complete(input());
    await c.complete(input({ model: 'llama-3.3-70b' }));
    expect(fixture?.requests[0]?.body.reasoning_effort).toBe('high');
    expect(fixture?.requests[1]?.body).not.toHaveProperty('reasoning_effort');
  });

  it('streams deltas in order', async () => {
    const c = await client(reply(['One', ' two', ' three']));
    const seen: string[] = [];
    let done: unknown;
    for await (const ev of c.stream(input())) {
      if ('delta' in ev) seen.push(ev.delta);
      else done = ev.done;
    }
    expect(seen).toEqual(['One', ' two', ' three']);
    expect(done).toMatchObject({ text: 'One two three', outputTokens: 3 });
  });

  it('401 is ai_provider_error with status 401', async () => {
    const c = await client((_r, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }));
    });
    const err = await c.complete(input()).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'ai_provider_error', status: 401 });
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it('lists models, with the details OpenRouter adds', async () => {
    const c = await client((_r, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'b', object: 'model', context_length: 200_000 },
            { id: 'a', object: 'model' },
          ],
        }),
      );
    });
    const models = await c.listModels();
    expect(models.map((m) => m.id)).toEqual(['a', 'b']);
    expect(models[1]?.contextWindow).toBe(200_000);
    expect(models[0]?.contextWindow).toBeNull();
  });

  it('Ollama models get size, quantization and context from its own API', async () => {
    const c = await client(
      (req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url === '/v1/models')
          return res.end(JSON.stringify({ object: 'list', data: [{ id: 'qwen3:14b' }] }));
        if (req.url === '/api/tags')
          return res.end(
            JSON.stringify({
              models: [
                {
                  name: 'qwen3:14b',
                  details: { parameter_size: '14.8B', quantization_level: 'Q4_K_M' },
                },
              ],
            }),
          );
        if (req.url === '/api/show')
          return res.end(JSON.stringify({ model_info: { 'qwen3.context_length': 40_960 } }));
        res.end('{}');
      },
      { preset: 'ollama', apiKey: null },
    );
    expect(await c.listModels()).toEqual([
      {
        id: 'qwen3:14b',
        name: null,
        contextWindow: 40_960,
        maxOutput: null,
        price: 'free',
        inputs: [],
        details: '14.8B · Q4_K_M',
        kind: null,
        structuredOutput: null,
      },
    ]);
  });
});
