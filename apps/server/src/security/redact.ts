// Shared rules for recognising secrets by name, and the text that replaces them.

export const REDACTED = '[REDACTED]';

// Header and variable names whose values are credentials. "auth(?!or(?!iz))" keeps author and
// authority out but authorization and authorized in.
const SENSITIVE_NAME =
  /auth(?!or(?!iz))|token|secret|key|cookie|session|passw|passcode|credential|signature|otp|pwd|jwt|bearer|hmac|cvv|ssn|connection[_-]?string/i;
// Short words need non-letter boundaries: pin, not spin.
const SENSITIVE_SHORT_NAME = /(?:^|[^a-z])(?:pass|pin|sig|sas|dsn)(?:$|[^a-z])/i;

const TEMPLATE_ONLY = /^\s*(?:(?:Bearer|Basic)\s+)?(?:\{\{[^}]*\}\}|\$\{[^}]*\})\s*$/i;

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name) || SENSITIVE_SHORT_NAME.test(name);
}

// A {{reference}}, an already-redacted value, or empty: nothing secret to hide.
export function isTemplateOrRedacted(value: string): boolean {
  const v = value.trim();
  return TEMPLATE_ONLY.test(value) || v === REDACTED || v === '';
}
