import dns from 'node:dns';
import nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AlertMessage,
  toEmail,
  toGeneric,
  toSlack,
  toTeams,
} from '../../src/alerts/formats.ts';
import { type Mail, type Mailer, NO_SMTP, noMailer, smtpMailer } from '../../src/alerts/mailer.ts';
import { type ChannelWithSecret, safeError, sendAlert } from '../../src/alerts/send.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { startWebhookReceiver, type WebhookReceiver } from '../fixtures/webhook-receiver.ts';

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 1_000_000,
});

const failed: AlertMessage = {
  kind: 'failed',
  scheduleId: 'sch_1',
  runId: 'run_1',
  scheduleName: 'Nightly <smoke> & co',
  targetName: 'Checkout',
  environmentName: 'Staging',
  result: { passed: 3, total: 5 },
  durationMs: 4200,
  at: '2026-12-31T09:00:00.000Z',
  timezone: 'Europe/London',
  failure: 'Expected 200 but got [click here](https://evil.example) <b>',
  streak: 2,
  links: {
    run: 'https://runvey.example/runs/run_1',
    schedule: 'https://runvey.example/schedules/sch_1',
  },
};

function recordingMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    available: true,
    sent,
    send: async (mail) => {
      sent.push(mail);
    },
  };
}

describe('alert formats', () => {
  it('Slack: an attachment in the failure colour, links as <url|label>, user text escaped', () => {
    const body = toSlack(failed) as {
      text: string;
      attachments: Array<{ color: string; title: string; text: string }>;
    };
    const [att] = body.attachments;
    expect(att?.color).toBe('#d92d20');
    expect(att?.title).toBe('Nightly &lt;smoke&gt; &amp; co failed (2 in a row)');
    expect(att?.text).toContain('<https://runvey.example/runs/run_1|Open the run>');
    expect(att?.text).toContain('<https://runvey.example/schedules/sch_1|Open the schedule>');
    expect(att?.text).toContain('&lt;b&gt;');
    expect(body.text).not.toContain('<smoke>');
  });

  it('Teams: an Adaptive Card in the message envelope, markdown in failure text shown literally', () => {
    const body = toTeams(failed) as {
      type: string;
      attachments: Array<{
        contentType: string;
        content: { type: string; body: Array<{ type: string; text?: string }> };
      }>;
    };
    expect(body.type).toBe('message');
    const [att] = body.attachments;
    expect(att?.contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(att?.content.type).toBe('AdaptiveCard');
    const texts = att?.content.body.map((b) => b.text ?? '') ?? [];
    expect(texts.some((t) => t.includes('\\[click here\\]\\(https://evil.example\\)'))).toBe(true);
    expect(texts.some((t) => t.includes('[click here](https://evil.example)'))).toBe(false);
  });

  it('generic: a stable event name, facts as an object, ids, links and a timestamp', () => {
    expect(toGeneric(failed)).toEqual({
      event: 'schedule.failed',
      title: 'Nightly <smoke> & co failed (2 in a row)',
      summary: '2 of 5 failed.',
      failure: 'Expected 200 but got [click here](https://evil.example) <b>',
      facts: {
        Test: 'Checkout',
        Environment: 'Staging',
        Result: '3/5 passed',
        Duration: '4.2 s',
        When: expect.stringContaining('2026'),
      },
      schedule: { id: 'sch_1', name: 'Nightly <smoke> & co' },
      run: { id: 'run_1', passed: 3, total: 5, durationMs: 4200 },
      links: [
        { label: 'Open the run', url: 'https://runvey.example/runs/run_1' },
        { label: 'Open the schedule', url: 'https://runvey.example/schedules/sch_1' },
      ],
      sentAt: '2026-12-31T09:00:00.000Z',
    });
    expect(toGeneric({ ...failed, kind: 'recovered' }).event).toBe('schedule.recovered');
  });

  it('email: a one-line subject even when a name has CR/LF, and markup escaped in the body', () => {
    const mail = toEmail({ ...failed, scheduleName: 'Nightly\r\nBcc: someone@evil.example' });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.subject.startsWith('[Runvey] ')).toBe(true);
    expect(mail.html).toContain('&lt;b&gt;');
    expect(mail.html).not.toContain('<b>');
    expect(mail.text).toContain('Result: 3/5 passed');
  });

  it('email: nodemailer writes one Subject header for a name with CR/LF', async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const spy = vi.spyOn(transport, 'sendMail');
    const mailer = smtpMailer({ from: 'runvey@example.test' }, transport);
    await mailer.send({
      to: ['ops@example.test'],
      ...toEmail({ ...failed, scheduleName: 'Nightly\r\nBcc: someone@evil.example' }),
    });
    const info = (await spy.mock.results[0]?.value) as { message: Buffer };
    const raw = info.message.toString('utf8');
    expect(raw).not.toMatch(/^Bcc:/im);
    expect(raw.match(/^Subject:/gim)).toHaveLength(1);
  });
});

describe('sendAlert', () => {
  let rx: WebhookReceiver;
  beforeEach(async () => {
    rx = await startWebhookReceiver();
  });
  afterEach(() => rx.close());

  const deps = (over: Partial<Parameters<typeof sendAlert>[2]> = {}) => ({
    netGuard: guard,
    mailer: noMailer,
    now: () => new Date(),
    retryDelaysMs: [1, 1],
    ...over,
  });
  const hook = (over: Partial<ChannelWithSecret> = {}): ChannelWithSecret => ({
    id: crypto.randomUUID(),
    name: 'Ops',
    type: 'webhook',
    format: 'generic',
    url: rx.url('/hooks/T000/secret-path'),
    recipients: [],
    enabled: true,
    ...over,
  });

  it('retries 503 until it works, 3 attempts in all', async () => {
    rx.answer({ status: 503 }, { status: 503 }, { status: 200 });
    await sendAlert(hook(), failed, deps());
    expect(rx.received).toHaveLength(3);
    expect(rx.received[0]?.headers['content-type']).toContain('application/json');
  });

  it('gives up after 3 attempts with the status only', async () => {
    rx.answer({ status: 503 }, { status: 503 }, { status: 503 }, { status: 200 });
    await expect(sendAlert(hook(), failed, deps())).rejects.toThrow(
      'The server answered HTTP 503.',
    );
    expect(rx.received).toHaveLength(3);
  });

  it('retries 429', async () => {
    rx.answer({ status: 429 }, { status: 200 });
    await sendAlert(hook(), failed, deps());
    expect(rx.received).toHaveLength(2);
  });

  it('tries a 404 once, and the error never shows the URL', async () => {
    rx.answer({ status: 404 });
    const err = await sendAlert(hook(), failed, deps()).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('The server answered HTTP 404.');
    expect(rx.received).toHaveLength(1);
  });

  it("doesn't follow a redirect", async () => {
    rx.answer({ status: 302, headers: { location: rx.url('/elsewhere') } });
    await expect(sendAlert(hook(), failed, deps())).rejects.toThrow('HTTP 302');
    expect(rx.received.map((r) => r.path)).toEqual(['/hooks/T000/secret-path']);
  });

  it('refuses a blocked destination without showing the URL', async () => {
    const err = await sendAlert(
      hook({ url: 'http://169.254.169.254/latest/secret-path' }),
      failed,
      deps(),
    ).catch((e: Error) => e);
    expect((err as Error).message).not.toContain('secret-path');
  });

  it('checks the address it connects to, so a host that re-resolves to a private one is refused', async () => {
    // DNS rebinding: the first answer is public, every later one is the private receiver.
    const closed = createNetGuard({
      blockPrivateNetworks: true,
      allowedPrivateHosts: [],
      maxResponseBytes: 1_000_000,
    });
    let calls = 0;
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
      _host: string,
      opts: unknown,
      cb: (...args: unknown[]) => void,
    ) => {
      const first = calls++ === 0;
      const address = first ? '93.184.216.34' : '127.0.0.1';
      const all = typeof opts === 'object' && opts !== null && (opts as { all?: boolean }).all;
      if (all) cb(null, [{ address, family: 4 }]);
      else cb(null, address, 4);
    }) as unknown as typeof dns.lookup);
    try {
      const port = new URL(rx.url('/')).port;
      const err = await sendAlert(
        hook({ url: `http://rebind.example:${port}/hooks/secret-path` }),
        failed,
        deps({ netGuard: closed }),
      ).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain('secret-path');
      expect(rx.received).toHaveLength(0);
    } finally {
      lookup.mockRestore();
    }
  });

  it('an error that quotes a URL reads [url]', () => {
    const msg = safeError(new Error('request to https://hooks.example/T0/B0/XYZ failed'));
    expect(msg).toBe('request to [url] failed');
  });

  it('holds back the 31st message in 10 minutes, with a reason', async () => {
    const channel = hook();
    for (let i = 0; i < 30; i++) await sendAlert(channel, failed, deps());
    await expect(sendAlert(channel, failed, deps())).rejects.toThrow(
      'Held back: more than 30 messages in 10 minutes to this channel.',
    );
    expect(rx.received).toHaveLength(30);
    // Ten minutes later the window has room again.
    const later = new Date(Date.now() + 10 * 60_000 + 1000);
    await sendAlert(channel, failed, deps({ now: () => later }));
    expect(rx.received).toHaveLength(31);
  });

  it('sends Slack and Teams shapes to their webhooks', async () => {
    await sendAlert(hook({ format: 'slack' }), failed, deps());
    await sendAlert(hook({ format: 'teams' }), failed, deps());
    expect(rx.received[0]?.body).toHaveProperty('attachments.0.color', '#d92d20');
    expect(rx.received[1]?.body).toHaveProperty('type', 'message');
  });

  it('mails an email channel, and without SMTP says what to set', async () => {
    const mailer = recordingMailer();
    const email = hook({
      type: 'email',
      format: null,
      url: null,
      recipients: ['ops@example.test'],
    });
    await sendAlert(email, failed, deps({ mailer }));
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toEqual(['ops@example.test']);
    await expect(sendAlert(email, failed, deps())).rejects.toThrow(NO_SMTP);
  });
});
