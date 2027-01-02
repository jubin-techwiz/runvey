import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DbHandle, rowsOf } from '../../src/db/client.ts';
import { aiProviders, users, workspaces } from '../../src/db/schema/index.ts';
import { AiConversationRepository } from '../../src/repositories/ai-conversation-repository.ts';
import { AiProviderRepository } from '../../src/repositories/ai-provider-repository.ts';
import { AiResultRepository } from '../../src/repositories/ai-result-repository.ts';
import { AiUsageRepository } from '../../src/repositories/ai-usage-repository.ts';
import { SecretCodec } from '../../src/repositories/secret-codec.ts';
import { WorkspaceAiSettingsRepository } from '../../src/repositories/workspace-ai-settings-repository.ts';
import { createTestDb } from '../support/db.ts';
import { testKeyring } from '../support/keyring.ts';

let h: DbHandle;
let providers: AiProviderRepository;
let usage: AiUsageRepository;
let results: AiResultRepository;
let conversations: AiConversationRepository;
let settings: WorkspaceAiSettingsRepository;
const WS = crypto.randomUUID();
const WS_GONE = crypto.randomUUID();
const ALICE = crypto.randomUUID();
const BOB = crypto.randomUUID();
const KEY = [['sk', 'ant'].join('-'), 'test', 'x'.repeat(20)].join('-');

const provider = (label: string) => ({
  preset: 'anthropic' as const,
  adapter: 'anthropic' as const,
  label,
  baseUrl: 'https://api.anthropic.com',
  apiKey: KEY,
  model: 'claude-opus-5-5',
  enabled: true,
  isDefault: false,
});
const usageRow = (workspaceId: string, feature: 'chat' | 'explain-failure', at: Date) => ({
  workspaceId,
  userId: ALICE,
  feature,
  providerId: null,
  model: 'm',
  inputTokens: 100,
  outputTokens: 10,
  cachedInputTokens: 0,
  status: 'ok',
  durationMs: 5,
  createdAt: at,
});

beforeAll(async () => {
  h = await createTestDb();
  await h.db.insert(workspaces).values([
    { id: WS, name: 'A', kind: 'team' },
    { id: WS_GONE, name: 'Gone', kind: 'team' },
  ]);
  await h.db.insert(users).values(
    [ALICE, BOB].map((id, i) => ({
      id,
      username: `u${i}`,
      displayName: `U${i}`,
      passwordHash: 'x',
      instanceRole: 'member',
    })),
  );
  const codec = new SecretCodec(testKeyring);
  providers = new AiProviderRepository(h.db, codec);
  usage = new AiUsageRepository(h.db);
  results = new AiResultRepository(h.db);
  conversations = new AiConversationRepository(h.db);
  settings = new WorkspaceAiSettingsRepository(h.db);
});
afterAll(async () => h.close());

describe('AI storage', () => {
  it('a provider key is stored encrypted and read back decrypted', async () => {
    const p = await providers.create(provider('Claude'));
    const [raw] = await h.db.select().from(aiProviders).where(eq(aiProviders.id, p.id));
    expect(raw?.apiKeyEnc).toBeTruthy();
    expect(raw?.apiKeyEnc).not.toBe(KEY);
    expect((await providers.get(p.id))?.apiKey).toBe(KEY);
    expect((await providers.list()).find((x) => x.id === p.id)?.hasKey).toBe(true);
  });

  it('one default at a time', async () => {
    const a = await providers.create({ ...provider('A'), isDefault: true });
    const b = await providers.create({ ...provider('B'), isDefault: true });
    expect((await providers.getDefault())?.id).toBe(b.id);
    await providers.setDefault(a.id);
    const list = await providers.list();
    expect(list.filter((p) => p.isDefault).map((p) => p.id)).toEqual([a.id]);
    await providers.update(a.id, { enabled: false });
    expect(await providers.getDefault()).toBeUndefined();
  });

  it('month totals sum by feature within the month only', async () => {
    const month = new Date('2027-01-01T00:00:00Z');
    await usage.record(usageRow(WS, 'chat', new Date('2027-01-05T00:00:00Z')));
    await usage.record(usageRow(WS, 'chat', new Date('2027-01-20T00:00:00Z')));
    await usage.record(usageRow(WS, 'explain-failure', new Date('2027-01-21T00:00:00Z')));
    await usage.record(usageRow(WS, 'chat', new Date('2026-12-31T23:59:00Z')));
    const t = await usage.monthTotals(WS, month);
    expect(t.total).toEqual({ calls: 3, inputTokens: 300, outputTokens: 30 });
    expect(t.byFeature.find((f) => f.feature === 'chat')).toEqual({
      feature: 'chat',
      calls: 2,
      inputTokens: 200,
      outputTokens: 20,
    });
    expect(await usage.deleteOlderThan(month)).toBe(1);
  });

  it('a conversation is invisible to another user', async () => {
    const c = await conversations.create({
      workspaceId: WS,
      userId: ALICE,
      subjectKind: null,
      subjectId: null,
      title: 'Why did it fail',
    });
    await conversations.appendMessage(c.id, { role: 'user', content: 'Why?', partial: false });
    expect((await conversations.get(c.id, ALICE))?.messages).toHaveLength(1);
    expect(await conversations.get(c.id, BOB)).toBeUndefined();
    expect(await conversations.list(WS, BOB)).toEqual([]);
    expect(await conversations.delete(c.id, BOB)).toBe(false);
    expect(await conversations.delete(c.id, ALICE)).toBe(true);
  });

  it('deleting a workspace removes its AI rows', async () => {
    await usage.record(usageRow(WS_GONE, 'chat', new Date()));
    await results.save({
      workspaceId: WS_GONE,
      feature: 'explain-failure',
      subjectKind: 'run',
      subjectId: 'r1',
      inputHash: 'h',
      proposal: { summary: 'x' },
      model: 'm',
      createdBy: ALICE,
    });
    expect(await results.find(WS_GONE, 'explain-failure', 'run', 'r1', 'h')).toBeDefined();
    const c = await conversations.create({
      workspaceId: WS_GONE,
      userId: ALICE,
      subjectKind: 'run',
      subjectId: 'r1',
      title: 't',
    });
    await conversations.appendMessage(c.id, { role: 'user', content: 'hi', partial: false });
    await settings.upsert(WS_GONE, { enabled: false, monthlyTokenCap: 5 });
    await h.db.delete(workspaces).where(eq(workspaces.id, WS_GONE));
    for (const table of [
      'ai_usage',
      'ai_results',
      'ai_conversations',
      'ai_messages',
      'workspace_ai_settings',
    ]) {
      const where =
        table === 'ai_messages' ? `conversation_id = '${c.id}'` : `workspace_id = '${WS_GONE}'`;
      const [row] = await rowsOf<{ n: number | string }>(
        h.db,
        sql.raw(`select count(*) as n from ${table} where ${where}`),
      );
      const n = Number(row?.n);
      expect(n, table).toBe(0);
    }
  });

  it('settings default to on with no cap', async () => {
    expect(await settings.get(WS)).toEqual({ enabled: true, monthlyTokenCap: null });
    await settings.upsert(WS, { enabled: false, monthlyTokenCap: 1000 });
    expect(await settings.get(WS)).toEqual({ enabled: false, monthlyTokenCap: 1000 });
  });

  it('a subject deletes its results', async () => {
    const base = {
      workspaceId: WS,
      feature: 'explain-failure' as const,
      subjectKind: 'run',
      inputHash: 'h',
      proposal: {},
      model: 'm',
      createdBy: null,
    };
    await results.save({ ...base, subjectId: 'keep' });
    await results.save({ ...base, subjectId: 'drop' });
    await results.deleteForSubject('run', 'drop');
    expect(await results.find(WS, 'explain-failure', 'run', 'drop', 'h')).toBeUndefined();
    expect(await results.find(WS, 'explain-failure', 'run', 'keep', 'h')).toBeDefined();
  });
});
