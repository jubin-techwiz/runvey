import { afterEach, describe, expect, it } from 'vitest';
import { createProviderClient } from '../../src/ai/providers/index.ts';
import { AiCallError, type AiCallInput } from '../../src/ai/providers/types.ts';
import { strictJsonSchema } from '../../src/ai/structured-output.ts';
import type { DecryptedAiProvider } from '../../src/repositories/ai-provider-repository.ts';
import { anthropicEvents, type Handler, sse, startFixture } from './fixture-server.ts';

const KEY = [['sk', 'ant'].join('-'), 'api03', 'k'.repeat(24)].join('-');
const ANTHROPIC = 'https://api.anthropic.com';
let fixture: Awaited<ReturnType<typeof startFixture>> | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

const row = (over: Partial<DecryptedAiProvider> = {}): DecryptedAiProvider => ({
  id: 'p1',
  preset: 'anthropic',
  adapter: 'anthropic',
  label: 'Claude',
  baseUrl: ANTHROPIC,
  apiKey: KEY,
  model: 'claude-opus-5-5',
  enabled: true,
  isDefault: true,
  ...over,
});
const input = (over: Partial<AiCallInput> = {}): AiCallInput => ({
  model: 'claude-opus-5-5',
  system: 'You explain failures.',
  messages: [{ role: 'user', content: 'Why did it fail?' }],
  effort: 'medium',
  maxTokens: 16000,
  ...over,
});

// Sends Anthropic's real host to the fixture, so the default-base-URL rules apply.
async function client(handler: Handler, over: Partial<DecryptedAiProvider> = {}) {
  fixture = await startFixture(handler);
  const target = fixture.url;
  const redirect: typeof fetch = (url, init) =>
    fetch(String(url instanceof Request ? url.url : url).replace(ANTHROPIC, target), init);
  return createProviderClient(row(over), redirect);
}
const reply =
  (text: string, opts = {}): Handler =>
  (_req, res) =>
    sse(res, anthropicEvents([{ text }], opts));

describe('Anthropic adapter', () => {
  it('sends effort and schema, never sampling or thinking', async () => {
    const c = await client(reply('{"ok":true}'));
    const schema = {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        why: { oneOf: [{ type: 'string', maxLength: 50 }, { type: 'number' }] },
      },
      required: ['ok'],
      additionalProperties: false,
    };
    const out = await c.complete(input({ schema }));
    expect(out.text).toBe('{"ok":true}');
    const body = fixture?.requests[0]?.body;
    expect(body.output_config).toEqual({
      effort: 'medium',
      format: { type: 'json_schema', schema: strictJsonSchema(schema) },
    });
    expect(JSON.stringify(body.output_config)).not.toMatch(/oneOf|"maxLength"/);
    expect(body.system).toEqual([
      { type: 'text', text: 'You explain failures.', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body.max_tokens).toBe(16000);
    expect(body.stream).toBe(true);
    for (const k of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) {
      expect(body).not.toHaveProperty(k);
    }
    expect(body.messages.at(-1).role).toBe('user');
  });

  it('uses the refusal fallback for Opus 5.5 on the Anthropic API', async () => {
    const c = await client(reply('fine'));
    await c.complete(input());
    const req = fixture?.requests[0];
    expect(req?.url).toBe('/v1/messages');
    expect(String(req?.headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01');
    expect(req?.body.fallbacks).toBe('default');
  });

  it('no fallback on a custom base URL or for claude-haiku-5-5', async () => {
    fixture = await startFixture(reply('fine'));
    const custom = createProviderClient(row({ baseUrl: fixture.url }), fetch);
    await custom.complete(input());
    const haiku = createProviderClient(row({ baseUrl: fixture.url }), fetch);
    await haiku.complete(input({ model: 'claude-haiku-5-5' }));
    for (const req of fixture.requests) {
      expect(req.body).not.toHaveProperty('fallbacks');
      expect(req.headers['anthropic-beta']).toBeUndefined();
    }
    await fixture.close();
    const viaDefault = await client(reply('fine'));
    await viaDefault.complete(input({ model: 'claude-haiku-5-5' }));
    expect(fixture?.requests[0]?.body).not.toHaveProperty('fallbacks');
  });

  it('a refusal is ai_refused', async () => {
    const c = await client(reply('', { stop: 'refusal' }));
    await expect(c.complete(input())).rejects.toMatchObject({ code: 'ai_refused' });
  });

  it('a fallback keeps only the text after the switch', async () => {
    const c = await client((_r, res) =>
      sse(res, anthropicEvents([{ text: '{"half' }, { fallback: true }, { text: '{"a":1}' }])),
    );
    expect((await c.complete(input())).text).toBe('{"a":1}');
  });

  it('usage includes cached input tokens', async () => {
    const c = await client(
      reply('x', { usage: { cache_read_input_tokens: 5, cache_creation_input_tokens: 2 } }),
    );
    const out = await c.complete(input());
    expect(out).toMatchObject({ inputTokens: 17, cachedInputTokens: 5, outputTokens: 7 });
  });

  it('a key in an error body is scrubbed', async () => {
    const c = await client((_r, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          type: 'error',
          error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` },
        }),
      );
    });
    const err = await c.complete(input()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiCallError);
    expect(err).toMatchObject({ code: 'ai_provider_error', status: 401 });
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(String((err as Error).message)).toContain('[REDACTED]');
  });

  it('a stream that goes quiet is ai_timeout', async () => {
    fixture = await startFixture((_r, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: ping\ndata: {"type":"ping"}\n\n');
    });
    const c = createProviderClient(row({ baseUrl: fixture.url }), fetch, {
      idleMs: 150,
      totalMs: 5000,
    });
    await expect(c.complete(input())).rejects.toMatchObject({ code: 'ai_timeout' });
  });
});
