import { describe, expect, it } from 'vitest';
import { smtpTransportOptions } from '../../src/alerts/mailer.ts';

const auth = { user: 'alerts', pass: ['not', 'a', 'secret'].join('-') };

describe('SMTP transport', () => {
  it('requires STARTTLS before sending a password over a plain connection', () => {
    const opts = smtpTransportOptions({
      from: 'a@example.com',
      host: 'smtp.example.com',
      port: 587,
      auth,
    });
    expect(opts.secure).toBe(false);
    expect(opts.requireTLS).toBe(true);
  });

  it('leaves TLS alone on an implicit-TLS port, and without a password', () => {
    expect(
      smtpTransportOptions({
        from: 'a@example.com',
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        auth,
      }).requireTLS,
    ).toBeUndefined();
    expect(
      smtpTransportOptions({ from: 'a@example.com', host: 'relay.internal', port: 25 }).requireTLS,
    ).toBeUndefined();
  });
});
