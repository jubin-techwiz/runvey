import {
  type AlertChannel,
  type AlertChannelList,
  type AlertTestResult,
  type CreateAlertChannelRequest,
  EMAIL_NEEDS_SMTP,
  MASKED_VALUE,
  MAX_ALERT_CHANNELS,
  MAX_ALERT_RECIPIENTS,
  type UpdateAlertChannelRequest,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, notFound } from '../errors.ts';
import {
  AlertChannelRepository,
  type AlertChannelRow,
  type AlertChannelValues,
} from '../repositories/alert-channel-repository.ts';
import { ScheduleRepository } from '../repositories/schedule-repository.ts';
import { DecryptError, type Keyring } from '../security/encryption.ts';
import { BlockedDestinationError, type NetGuard } from '../security/net-guard.ts';
import { oneLine, testMessage } from './formats.ts';
import type { Mailer } from './mailer.ts';
import { type ChannelWithSecret, safeError, sendAlert } from './send.ts';

const NOT_FOUND = 'No such alert channel.';
const NOT_A_URL = 'Enter an http:// or https:// URL for the webhook.';
const EMAIL_RE = /^[^\s@<>,;"()]+@[^\s@<>,;"()]+\.[^\s@<>,;"()]+$/;

const urlAad = (id: string) => `alert-channel:${id}:url`;

export function toAlertChannel(row: AlertChannelRow): AlertChannel {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    format: row.type === 'webhook' ? (row.format ?? 'generic') : null,
    host: row.type === 'webhook' ? row.host : null,
    recipients: row.type === 'email' ? row.recipients : [],
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// The channel with its URL decrypted, for sending. A URL the configured key can't read is null,
// so nothing is sent ("This channel has no webhook URL.") rather than ciphertext.
export function channelWithSecret(row: AlertChannelRow, keyring: Keyring): ChannelWithSecret {
  let url: string | null = null;
  if (row.type === 'webhook' && row.url) {
    try {
      url = keyring.decrypt(row.url, urlAad(row.id));
    } catch (err) {
      if (!(err instanceof DecryptError)) throw err;
    }
  }
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    format: row.type === 'webhook' ? (row.format ?? 'generic') : null,
    url,
    recipients: row.recipients,
    enabled: row.enabled,
  };
}

export type ChannelServiceDeps = {
  db: Db;
  keyring: Keyring;
  audit: AuditSink;
  netGuard: NetGuard;
  mailer: Mailer;
  now?: () => Date;
};

// Alert channels of the current workspace. A webhook URL is checked against the outbound policy,
// encrypted before it is stored, and never returned: the API shows its host.
export class AlertChannelService {
  private readonly repo: AlertChannelRepository;
  private readonly schedules: ScheduleRepository;
  private readonly keyring: Keyring;
  private readonly audit: AuditSink;
  private readonly netGuard: NetGuard;
  private readonly mailer: Mailer;
  private readonly now: () => Date;

  constructor(deps: ChannelServiceDeps) {
    this.repo = new AlertChannelRepository(deps.db);
    this.schedules = new ScheduleRepository(deps.db);
    this.keyring = deps.keyring;
    this.audit = deps.audit;
    this.netGuard = deps.netGuard;
    this.mailer = deps.mailer;
    this.now = deps.now ?? (() => new Date());
  }

  async list(): Promise<AlertChannelList> {
    const rows = await this.repo.list();
    return { channels: rows.map(toAlertChannel), emailAvailable: this.mailer.available };
  }

  async create(input: CreateAlertChannelRequest): Promise<AlertChannel> {
    if ((await this.repo.count()) >= MAX_ALERT_CHANNELS) {
      throw badRequest(`A workspace can have at most ${MAX_ALERT_CHANNELS} alert channels.`);
    }
    const id = crypto.randomUUID();
    const base = {
      id,
      name: input.name,
      enabled: input.enabled,
      createdBy: requireWorkspace().userId ?? null,
    };
    let values: AlertChannelValues;
    if (input.type === 'webhook') {
      const { url, host } = this.checkUrl(input.webhook.url);
      values = {
        ...base,
        type: 'webhook',
        format: input.webhook.format,
        url: this.keyring.encrypt(url, urlAad(id)),
        host,
      };
    } else {
      if (!this.mailer.available) throw badRequest(EMAIL_NEEDS_SMTP);
      values = { ...base, type: 'email', recipients: checkRecipients(input.email.recipients) };
    }
    const row = await this.repo.create(values);
    this.record('alert-channel.created', row.id);
    return toAlertChannel(row);
  }

  async update(id: string, input: UpdateAlertChannelRequest): Promise<AlertChannel> {
    const stored = await this.require(id);
    if (input.webhook && stored.type !== 'webhook') {
      throw badRequest('An email channel has no webhook.');
    }
    if (input.email && stored.type !== 'email') {
      throw badRequest('A webhook channel has no email addresses.');
    }
    const patch: Partial<Omit<AlertChannelValues, 'id'>> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.enabled !== undefined) patch.enabled = input.enabled;
    if (input.webhook?.format !== undefined) patch.format = input.webhook.format;
    const url = input.webhook?.url;
    if (url !== undefined && url !== MASKED_VALUE) {
      const checked = this.checkUrl(url);
      patch.url = this.keyring.encrypt(checked.url, urlAad(id));
      patch.host = checked.host;
    }
    if (input.email) patch.recipients = checkRecipients(input.email.recipients);
    const row = await this.repo.change(id, patch);
    if (!row) throw notFound(NOT_FOUND);
    this.record('alert-channel.updated', id);
    return toAlertChannel(row);
  }

  async delete(id: string): Promise<void> {
    if (!(await this.repo.delete(id))) throw notFound(NOT_FOUND);
    await this.schedules.removeChannel(id);
    this.record('alert-channel.deleted', id);
  }

  // Sends a test message now. Always an answer: a channel that can't be reached is ok: false.
  async test(id: string): Promise<AlertTestResult> {
    const row = await this.require(id);
    try {
      await sendAlert(this.withSecret(row), testMessage(row.name, this.now()), {
        netGuard: this.netGuard,
        mailer: this.mailer,
        now: this.now,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: safeError(err) };
    }
  }

  withSecret(row: AlertChannelRow): ChannelWithSecret {
    return channelWithSecret(row, this.keyring);
  }

  private checkUrl(raw: string): { url: string; host: string } {
    const url = raw.trim();
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw badRequest(NOT_A_URL);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw badRequest(NOT_A_URL);
    try {
      this.netGuard.assertUrlAllowed(url);
    } catch (err) {
      if (err instanceof BlockedDestinationError) throw badRequest(safeError(err));
      throw err;
    }
    return { url, host: parsed.host };
  }

  private async require(id: string): Promise<AlertChannelRow> {
    const row = await this.repo.findById(id);
    if (!row) throw notFound(NOT_FOUND);
    return row;
  }

  private record(type: string, targetId: string) {
    const ctx = requireWorkspace();
    this.audit.record({
      type,
      targetId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
  }
}

function checkRecipients(to: string[]): string[] {
  const list = [...new Set(to.map((a) => a.trim()).filter(Boolean))];
  if (list.length === 0) throw badRequest('Add at least one email address.');
  if (list.length > MAX_ALERT_RECIPIENTS) {
    throw badRequest(`A channel can have at most ${MAX_ALERT_RECIPIENTS} email addresses.`);
  }
  const bad = list.find((a) => a.length > 254 || !EMAIL_RE.test(a));
  if (bad) throw badRequest(`“${oneLine(bad, 60)}” isn't a valid email address.`);
  return list;
}
