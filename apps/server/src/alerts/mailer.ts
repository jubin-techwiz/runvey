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

type SmtpInput = { from: string } & Partial<Omit<SmtpSettings, 'from'>>;

// A password never crosses a plain connection: without implicit TLS, the server must offer
// STARTTLS or the send fails.
export function smtpTransportOptions(settings: SmtpInput) {
  const secure = settings.secure ?? false;
  return {
    host: settings.host,
    port: settings.port,
    secure,
    ...(settings.auth ? { auth: settings.auth } : {}),
    ...(settings.auth && !secure ? { requireTLS: true } : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  };
}

// SMTP through nodemailer. Tests pass their own transport (a stream transport writes the message
// without sending it).
export function smtpMailer(settings: SmtpInput, transport?: Transporter): Mailer {
  const smtp = transport ?? nodemailer.createTransport(smtpTransportOptions(settings));
  return {
    available: true,
    send: async (mail) => {
      await smtp.sendMail({ from: settings.from, ...mail });
    },
  };
}
