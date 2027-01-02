import http from 'node:http';
import https from 'node:https';
import type { AlertChannelType, WebhookFormat } from '@runvey/contracts';
import { BlockedDestinationError, type NetGuard } from '../security/net-guard.ts';
import { type AlertMessage, oneLine, toEmail, toGeneric, toSlack, toTeams } from './formats.ts';
import { type Mailer, NO_SMTP } from './mailer.ts';

// A channel as the sender needs it: with the webhook URL decrypted. Never leaves the server.
export type ChannelWithSecret = {
  id: string;
  name: string;
  type: AlertChannelType;
  format: WebhookFormat | null;
  url: string | null;
  recipients: string[];
  enabled: boolean;
};

export type SendDeps = {
  netGuard: NetGuard;
  mailer: Mailer;
  now: () => Date;
  // Waits before the 2nd and 3rd attempts; tests shorten them.
  retryDelaysMs?: number[];
  timeoutMs?: number;
};

const DEFAULT_RETRY_DELAYS_MS = [1000, 4000];
const DEFAULT_TIMEOUT_MS = 10_000;
// At most this many messages per channel per window: a runaway schedule must not flood a room.
const RATE_LIMIT = { max: 30, windowMs: 10 * 60_000 };

// A delivery failure whose message is safe to store and show: never a URL, never a response body.
export class AlertDeliveryError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'AlertDeliveryError';
    this.retryable = retryable;
  }
}

// A message that can be stored and shown: URLs (a webhook URL is a secret) become [url], one line.
export function safeError(err: unknown): string {
  if (err instanceof AlertDeliveryError) return err.message;
  const raw = err instanceof Error ? err.message : String(err ?? 'unknown error');
  return oneLine(raw.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]'), 200);
}

// The sliding window per channel, in memory: it starts empty after a restart (Stitch's rule).
const sentAt = new Map<string, number[]>();
function withinRateLimit(channelId: string, now: number): boolean {
  const recent = (sentAt.get(channelId) ?? []).filter((t) => now - t < RATE_LIMIT.windowMs);
  const ok = recent.length < RATE_LIMIT.max;
  if (ok) recent.push(now);
  sentAt.set(channelId, recent);
  return ok;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function payloadFor(format: WebhookFormat | null, message: AlertMessage) {
  if (format === 'slack') return toSlack(message);
  if (format === 'teams') return toTeams(message);
  return toGeneric(message);
}

// One POST through the net guard's agents: their lookup checks the address actually connected to,
// so a host that resolves to a public address for the pre-flight and a private one after (DNS
// rebinding) is still refused. Redirects aren't followed: a webhook that redirects is
// misconfigured, and following it would send the alert elsewhere.
function postOnce(url: string, body: string, timeoutMs: number, guard: NetGuard): Promise<void> {
  const target = new URL(url);
  const isHttps = target.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const req = (isHttps ? https.request : http.request)(
      target,
      {
        method: 'POST',
        agent: isHttps ? guard.agents.https : guard.agents.http,
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'user-agent': 'Runvey-Alerts',
        },
      },
      (res) => {
        clearTimeout(timer);
        // The body is never read: it isn't needed, and it may echo the request.
        res.resume();
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) resolve();
        else
          reject(
            new AlertDeliveryError(
              `The server answered HTTP ${status}.`,
              status >= 500 || status === 429,
            ),
          );
      },
    );
    // The whole delivery, connecting included, has timeoutMs; a slow answer isn't retried.
    const timer = setTimeout(() => {
      req.destroy();
      reject(
        new AlertDeliveryError(
          `The webhook didn't answer within ${Math.round(timeoutMs / 1000)} s.`,
          false,
        ),
      );
    }, timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      if (err instanceof BlockedDestinationError) {
        reject(new AlertDeliveryError(safeError(err), false));
        return;
      }
      const code = (err as { code?: unknown }).code;
      reject(
        new AlertDeliveryError(
          typeof code === 'string' ? `Couldn't reach the webhook (${code}).` : safeError(err),
          true,
        ),
      );
    });
    req.end(body);
  });
}

async function postWebhook(url: string, payload: unknown, deps: SendDeps): Promise<void> {
  try {
    await deps.netGuard.assertUrlResolvesSafely(url);
  } catch (err) {
    if (err instanceof BlockedDestinationError) {
      throw new AlertDeliveryError(safeError(err), false);
    }
    throw new AlertDeliveryError("Couldn't resolve the webhook's host.", false);
  }
  const body = JSON.stringify(payload);
  const delays = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  for (let attempt = 0; ; attempt++) {
    try {
      await postOnce(url, body, timeoutMs, deps.netGuard);
      return;
    } catch (err) {
      const delay = delays[attempt];
      if (!(err instanceof AlertDeliveryError) || !err.retryable || delay === undefined) throw err;
      await sleep(delay);
    }
  }
}

// Sends one message to one channel. Throws an error whose message is safe to store.
export async function sendAlert(
  channel: ChannelWithSecret,
  message: AlertMessage,
  deps: SendDeps,
): Promise<void> {
  if (!withinRateLimit(channel.id, deps.now().getTime())) {
    throw new AlertDeliveryError(
      `Held back: more than ${RATE_LIMIT.max} messages in ${RATE_LIMIT.windowMs / 60_000} minutes to this channel.`,
      false,
    );
  }
  if (channel.type === 'email') {
    if (!deps.mailer.available) throw new AlertDeliveryError(NO_SMTP, false);
    try {
      await deps.mailer.send({ to: channel.recipients, ...toEmail(message) });
    } catch (err) {
      throw new AlertDeliveryError(safeError(err), false);
    }
    return;
  }
  if (!channel.url) throw new AlertDeliveryError('This channel has no webhook URL.', false);
  await postWebhook(channel.url, payloadFor(channel.format, message), deps);
}
