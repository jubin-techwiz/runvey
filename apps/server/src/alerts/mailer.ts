import { EMAIL_NEEDS_SMTP } from '@runvey/contracts';
import nodemailer, { type Transporter } from 'nodemailer';
import type { SmtpSettings } from '../config/env.ts';

export const NO_SMTP = EMAIL_NEEDS_SMTP;

export type Mail = { to: string[]; subject: string; text: string; html: string };

// Where email alerts go out. `available` is false when no SMTP server is set up.
export type Mailer = { readonly available: boolean; send(mail: Mail): Promise<void> };

export const noMailer: Mailer = {
  available: false,
  send: async () => {
    throw new Error(NO_SMTP);
  },
};

const SMTP_TIMEOUT_MS = 15_000;

// SMTP through nodemailer. Tests pass their own transport (a stream transport writes the message
// without sending it).
export function smtpMailer(
  settings: { from: string } & Partial<Omit<SmtpSettings, 'from'>>,
  transport?: Transporter,
): Mailer {
  const smtp =
    transport ??
    nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure ?? false,
      ...(settings.auth ? { auth: settings.auth } : {}),
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  return {
    available: true,
    send: async (mail) => {
      await smtp.sendMail({ from: settings.from, ...mail });
    },
  };
}
