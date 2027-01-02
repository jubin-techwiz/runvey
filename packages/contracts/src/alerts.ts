import { z } from 'zod';

const Name = z.string().trim().min(1, 'Give it a name.').max(200);

export const MAX_ALERT_CHANNELS = 50;
export const MAX_ALERT_RECIPIENTS = 20;

export const EMAIL_NEEDS_SMTP =
  'Email alerts need an SMTP server. Set RUNVEY_SMTP_HOST and RUNVEY_SMTP_FROM.';

export const AlertChannelType = z.enum(['webhook', 'email']).meta({ id: 'AlertChannelType' });
export type AlertChannelType = z.infer<typeof AlertChannelType>;

// The body a webhook gets: Slack's, a Teams Adaptive Card, or Runvey's own JSON.
export const WebhookFormat = z.enum(['generic', 'slack', 'teams']).meta({ id: 'WebhookFormat' });
export type WebhookFormat = z.infer<typeof WebhookFormat>;

// A webhook URL is a credential (Slack and Teams carry the secret in the path), so it is never
// returned: only its host.
export const AlertChannel = z
  .object({
    id: z.string(),
    name: z.string(),
    type: AlertChannelType,
    // Null for email.
    format: WebhookFormat.nullable(),
    host: z.string().nullable(),
    recipients: z.array(z.string()),
    enabled: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'AlertChannel' });
export type AlertChannel = z.infer<typeof AlertChannel>;

export const AlertChannelList = z
  .object({
    channels: z.array(AlertChannel),
    // False when no SMTP server is set up: email channels can't be created.
    emailAvailable: z.boolean(),
  })
  .meta({ id: 'AlertChannelList' });
export type AlertChannelList = z.infer<typeof AlertChannelList>;

const Url = z.string().max(2000);
const Recipients = z.array(z.string().max(320)).max(100);

export const CreateAlertChannelRequest = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('webhook'),
        name: Name,
        enabled: z.boolean().default(true),
        webhook: z.object({ url: Url, format: WebhookFormat.default('generic') }).strict(),
      })
      .strict(),
    z
      .object({
        type: z.literal('email'),
        name: Name,
        enabled: z.boolean().default(true),
        email: z.object({ recipients: Recipients }).strict(),
      })
      .strict(),
  ])
  .meta({ id: 'CreateAlertChannelRequest' });
export type CreateAlertChannelRequest = z.infer<typeof CreateAlertChannelRequest>;

// Only the fields sent change. A missing URL, or MASKED_VALUE ("***"), keeps the stored one; so does a missing format.
export const UpdateAlertChannelRequest = z
  .object({
    name: Name.optional(),
    enabled: z.boolean().optional(),
    webhook: z
      .object({ url: Url.optional(), format: WebhookFormat.optional() })
      .strict()
      .optional(),
    email: z.object({ recipients: Recipients }).strict().optional(),
  })
  .strict()
  .meta({ id: 'UpdateAlertChannelRequest' });
export type UpdateAlertChannelRequest = z.infer<typeof UpdateAlertChannelRequest>;

// "Send test" always answers 200: a channel that can't be reached is a result, not an error.
export const AlertTestResult = z
  .object({ ok: z.boolean(), error: z.string().optional() })
  .meta({ id: 'AlertTestResult' });
export type AlertTestResult = z.infer<typeof AlertTestResult>;
