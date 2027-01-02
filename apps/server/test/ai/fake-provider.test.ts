import { describe, expect, it } from 'vitest';
import { FakeProvider } from '../../src/ai/providers/fake.ts';
import { loadEnv } from '../../src/config/env.ts';

const input = {
  model: 'fake',
  system: 'You explain failures.',
  messages: [{ role: 'user' as const, content: 'Why?' }],
  effort: 'medium' as const,
  maxTokens: 16000,
  feature: 'explain-failure' as const,
};

describe('Fake provider', () => {
  it('records the prompt', async () => {
    const fake = new FakeProvider();
    fake.script('explain-failure', { summary: 'It timed out.' });
    const out = await fake.complete(input);
    expect(JSON.parse(out.text)).toEqual({ summary: 'It timed out.' });
    expect(fake.lastInput?.system).toBe('You explain failures.');
    expect(fake.lastInput?.messages[0]?.content).toBe('Why?');
  });

  it('plays refusals, bad JSON and cut streams', async () => {
    const fake = new FakeProvider();
    fake.script('explain-failure', { refuse: true });
    await expect(fake.complete(input)).rejects.toMatchObject({ code: 'ai_refused' });
    fake.script('explain-failure', { badJson: true });
    await expect(fake.complete(input).then((r) => JSON.parse(r.text))).rejects.toThrow();
    fake.script('chat', { cutAfter: 2, text: 'abcdef' });
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const ev of fake.stream({ ...input, feature: 'chat' })) {
          if ('delta' in ev) seen.push(ev.delta);
        }
      })(),
    ).rejects.toMatchObject({ code: 'ai_provider_error', status: 502 });
    expect(seen.join('')).toBe('ab');
  });

  it('refuses to load in production', () => {
    const base = { DATABASE_URL: 'pglite:memory', RUNVEY_AI_FAKE: '1' };
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/RUNVEY_AI_FAKE/);
    expect(loadEnv({ ...base, NODE_ENV: 'test' }).RUNVEY_AI_FAKE).toBe(true);
    expect(loadEnv({ DATABASE_URL: 'pglite:memory' }).RUNVEY_AI_FAKE).toBe(false);
  });
});
