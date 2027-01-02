import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeProvider, loadFakeAnswers } from '../../src/ai/providers/fake.ts';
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

  it('answers from a script file on every call (e2e runs)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runvey-fake-'));
    const file = path.join(dir, 'answers.json');
    fs.writeFileSync(file, JSON.stringify({ 'explain-failure': { summary: 'Scripted.' } }));
    const fake = new FakeProvider(loadFakeAnswers(file));
    for (const _ of [1, 2])
      expect(JSON.parse((await fake.complete(input)).text)).toEqual({ summary: 'Scripted.' });
    // Features the file leaves out keep the built-in answer.
    const chat = await fake.complete({ ...input, feature: 'chat' });
    expect(chat.text).toMatch(/test assistant/);
    fs.writeFileSync(file, JSON.stringify({ 'not-a-feature': 'x' }));
    expect(() => loadFakeAnswers(file)).toThrow(/not-a-feature/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads the script path from RUNVEY_AI_FAKE_SCRIPT', () => {
    const env = loadEnv({
      DATABASE_URL: 'pglite:memory',
      RUNVEY_AI_FAKE: '1',
      RUNVEY_AI_FAKE_SCRIPT: '/tmp/answers.json',
    });
    expect(env.RUNVEY_AI_FAKE_SCRIPT).toBe('/tmp/answers.json');
  });
});
