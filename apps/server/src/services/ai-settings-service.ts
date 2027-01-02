import {
  type AiModelInfo,
  type AiProbeRequest,
  type AiProvider,
  type AiProviderTestResult,
  type AiStatus,
  type AiUsageSummary,
  type CreateAiProviderRequest,
  PRESETS,
  type UpdateAiProviderRequest,
  type WorkspaceAiSettings,
} from '@runvey/contracts';
import { aiError } from '../ai/errors.ts';
import { createProviderClient, type FakeProvider } from '../ai/providers/index.ts';
import type { AiProviderClient } from '../ai/providers/types.ts';
import type { AuditSink } from '../auth/audit.ts';
import type { Db } from '../db/client.ts';
import { badRequest, notFound } from '../errors.ts';
import {
  AiProviderRepository,
  type AiProviderSummary,
  type DecryptedAiProvider,
} from '../repositories/ai-provider-repository.ts';
import { AiUsageRepository } from '../repositories/ai-usage-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { WorkspaceAiSettingsRepository } from '../repositories/workspace-ai-settings-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import { trimTrailingSlashes } from '../util/text.ts';

const KEY_AGAIN = 'Enter the API key again';

// Two base URLs name the same place: scheme, host and port, and the path without trailing slashes.
function sameAddress(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u.trim());
      return `${x.protocol}//${x.host}${trimTrailingSlashes(x.pathname)}`;
    } catch {
      return u.trim();
    }
  };
  return norm(a) === norm(b);
}

export type AiSettingsDeps = {
  db: Db;
  keyring: Keyring;
  // The guarded fetch: every provider call goes through the network guard.
  fetch: typeof fetch;
  // Set when RUNVEY_AI_FAKE=1: every provider is this fake.
  fake?: FakeProvider;
  audit: AuditSink;
  now?: () => Date;
};

const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const NOT_FOUND = "This AI provider doesn't exist.";

// Providers (instance admins), each workspace's switch and cap, and the gate every AI call passes.
export class AiSettingsService {
  private readonly providers: AiProviderRepository;
  private readonly settings: WorkspaceAiSettingsRepository;
  private readonly usageRepo: AiUsageRepository;
  private readonly deps: AiSettingsDeps;

  constructor(deps: AiSettingsDeps) {
    this.deps = deps;
    this.providers = new AiProviderRepository(deps.db, new SecretCodec(deps.keyring));
    this.settings = new WorkspaceAiSettingsRepository(deps.db);
    this.usageRepo = new AiUsageRepository(deps.db);
  }

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  clientFor(row: DecryptedAiProvider): AiProviderClient {
    return this.deps.fake ?? createProviderClient(row, this.deps.fetch);
  }

  private view(p: AiProviderSummary): AiProvider {
    return {
      id: p.id,
      preset: p.preset,
      label: p.label,
      baseUrl: p.baseUrl,
      hasKey: p.hasKey,
      model: p.model,
      enabled: p.enabled,
      isDefault: p.isDefault,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async mustGet(id: string): Promise<DecryptedAiProvider> {
    const row = await this.providers.get(id);
    if (!row) throw notFound(NOT_FOUND);
    return row;
  }

  // --- Providers (instance admins) ---

  async listProviders(): Promise<AiProvider[]> {
    return (await this.providers.list()).map((p) => this.view(p));
  }

  async createProvider(req: CreateAiProviderRequest, actorId?: string): Promise<AiProvider> {
    const preset = PRESETS[req.preset];
    // The first provider, or one added while none is the default, becomes the default.
    const hasDefault = (await this.providers.list()).some((p) => p.isDefault);
    const created = await this.providers.create({
      preset: req.preset,
      adapter: preset.adapter,
      label: req.label,
      baseUrl: req.baseUrl || preset.baseUrl,
      apiKey: req.apiKey ?? null,
      model: req.model,
      enabled: req.enabled,
      isDefault: req.isDefault === true || !hasDefault,
    });
    this.auditAs('ai.provider.created', created.id, actorId);
    return this.view(created);
  }

  async updateProvider(
    id: string,
    req: UpdateAiProviderRequest,
    actorId?: string,
  ): Promise<AiProvider> {
    const saved = await this.mustGet(id);
    const home = saved.baseUrl || PRESETS[saved.preset].baseUrl;
    const moving =
      req.baseUrl !== undefined && !sameAddress(req.baseUrl || PRESETS[saved.preset].baseUrl, home);
    if (moving && req.apiKey === undefined && saved.apiKey) {
      throw badRequest(`${KEY_AGAIN} to change the address.`);
    }
    const updated = await this.providers.update(id, {
      ...(req.label !== undefined ? { label: req.label } : {}),
      ...(req.baseUrl !== undefined ? { baseUrl: req.baseUrl } : {}),
      ...(req.apiKey !== undefined ? { apiKey: req.apiKey } : {}),
      ...(req.model !== undefined ? { model: req.model } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.isDefault ? { isDefault: true } : {}),
    });
    if (!updated) throw notFound(NOT_FOUND);
    if (req.apiKey !== undefined) this.auditAs('ai.provider.key_changed', id, actorId);
    return this.view(updated);
  }

  async deleteProvider(id: string, actorId?: string): Promise<void> {
    if (!(await this.providers.delete(id))) throw notFound(NOT_FOUND);
    this.auditAs('ai.provider.deleted', id, actorId);
  }

  private auditAs(type: string, targetId: string, actorId?: string) {
    this.deps.audit.record({ type, targetId, at: this.now(), ...(actorId ? { actorId } : {}) });
  }

  // One small request, to check the provider answers. Not counted against any workspace.
  async testMessage(id: string, prompt: string): Promise<AiProviderTestResult> {
    return this.send(await this.mustGet(id), prompt);
  }

  private async send(row: DecryptedAiProvider, prompt: string): Promise<AiProviderTestResult> {
    const started = performance.now();
    const out = await this.clientFor(row).complete({
      model: row.model,
      system: 'Reply in one short sentence.',
      messages: [{ role: 'user', content: prompt }],
      effort: 'low',
      maxTokens: 1000,
      feature: 'provider-test',
    });
    return {
      reply: out.text,
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      durationMs: Math.round(performance.now() - started),
    };
  }

  // A provider's settings as typed in the form, before they are saved. Editing lends the saved
  // key when no new one is typed, but only to the preset and address it was saved for: a key
  // never leaves for a host its owner didn't choose.
  private async draft(
    req: AiProbeRequest,
    model: string,
    actorId: string | undefined,
  ): Promise<DecryptedAiProvider> {
    const preset = PRESETS[req.preset];
    const saved = req.providerId ? await this.mustGet(req.providerId) : undefined;
    const baseUrl = req.baseUrl || saved?.baseUrl || preset.baseUrl;
    const lend =
      saved !== undefined &&
      !req.apiKey &&
      saved.preset === req.preset &&
      sameAddress(baseUrl, saved.baseUrl || preset.baseUrl);
    const apiKey = req.apiKey || (lend ? saved.apiKey : null);
    if (preset.keyRequired && !apiKey) {
      throw badRequest(saved ? `${KEY_AGAIN} for this address.` : 'Enter the API key first.');
    }
    if (lend && saved.apiKey) this.auditAs('ai.provider.key_used_for_probe', saved.id, actorId);
    return {
      id: saved?.id ?? 'draft',
      preset: req.preset,
      adapter: preset.adapter,
      label: preset.label,
      baseUrl,
      apiKey,
      model,
      enabled: true,
      isDefault: false,
    };
  }

  async probeModels(req: AiProbeRequest, actorId?: string): Promise<AiModelInfo[]> {
    return this.clientFor(await this.draft(req, '', actorId)).listModels();
  }

  async probeMessage(
    req: AiProbeRequest & { model: string },
    actorId?: string,
  ): Promise<AiProviderTestResult> {
    return this.send(await this.draft(req, req.model, actorId), 'Reply with the word OK.');
  }

  // --- Workspaces ---

  workspaceSettings(workspaceId: string): Promise<WorkspaceAiSettings> {
    return this.settings.get(workspaceId);
  }

  setEnabled(workspaceId: string, enabled: boolean): Promise<WorkspaceAiSettings> {
    return this.settings.upsert(workspaceId, { enabled });
  }

  setCap(workspaceId: string, monthlyTokenCap: number | null): Promise<WorkspaceAiSettings> {
    return this.settings.upsert(workspaceId, { monthlyTokenCap });
  }

  async usage(workspaceId: string): Promise<AiUsageSummary> {
    const start = monthStart(this.now());
    const totals = await this.usageRepo.monthTotals(workspaceId, start);
    const { monthlyTokenCap } = await this.settings.get(workspaceId);
    return { month: start.toISOString().slice(0, 7), ...totals, cap: monthlyTokenCap };
  }

  // ai_usage is kept 13 months, whatever happens to runs (spec M4b §5.7). Returns rows deleted.
  pruneUsage(now = this.now()): Promise<number> {
    const cutoff = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, now.getUTCDate()),
    );
    return this.usageRepo.deleteOlderThan(cutoff);
  }

  private async overCap(workspaceId: string, cap: number | null): Promise<boolean> {
    if (cap === null) return false;
    const { total } = await this.usageRepo.monthTotals(workspaceId, monthStart(this.now()));
    return total.inputTokens + total.outputTokens >= cap;
  }

  // --- The gate ---

  async status(workspaceId: string): Promise<AiStatus> {
    const row = await this.providers.getDefault();
    if (!row) return { available: false, reason: 'not_configured' };
    const provider = { label: row.label, model: row.model };
    const s = await this.settings.get(workspaceId);
    if (!s.enabled) return { available: false, reason: 'disabled', provider };
    if (await this.overCap(workspaceId, s.monthlyTokenCap)) {
      return { available: false, reason: 'quota', provider };
    }
    return { available: true, reason: 'ok', provider };
  }

  // The provider an AI call in this workspace uses, or the AiCallError that says why there is none.
  async providerFor(
    workspaceId: string,
  ): Promise<{ row: DecryptedAiProvider; client: AiProviderClient }> {
    const row = await this.providers.getDefault();
    if (!row) throw aiError('ai_not_configured');
    const s = await this.settings.get(workspaceId);
    if (!s.enabled) throw aiError('ai_disabled');
    if (await this.overCap(workspaceId, s.monthlyTokenCap)) throw aiError('ai_quota');
    return { row, client: this.clientFor(row) };
  }

  async assertUnderCap(workspaceId: string): Promise<void> {
    const { monthlyTokenCap } = await this.settings.get(workspaceId);
    if (await this.overCap(workspaceId, monthlyTokenCap)) throw aiError('ai_quota');
  }
}
