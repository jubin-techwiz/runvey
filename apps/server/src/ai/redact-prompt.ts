import type { KnownSecrets } from '../security/known-secrets.ts';
import { isSensitiveName, isTemplateOrRedacted, REDACTED } from '../security/redact.ts';

// Secret shapes worth catching wherever they appear, even under an unremarkable name.
const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bghp_[A-Za-z0-9]{36}\b/g,
];
// "Bearer <token>": the token is 8+ token characters, so prose ("the Bearer header") is left alone.
const BEARER = /\b(Bearer\s+)(?!\{\{)[A-Za-z0-9._~+/=-]{8,}/g;
// "name": "value" in JSON, and "Name: value" header lines, where the name says it's a secret.
const JSON_FIELD = /"([^"\\]{1,100})"(\s*:\s*)"((?:[^"\\]|\\.){1,4096})"/g;
const HEADER_LINE = /^([A-Za-z0-9-]{1,100})(:[ \t]*)(\S.*)$/gm;

const redactNamed = (name: string, sep: string, value: string, quote: string) =>
  isSensitiveName(name) && !isTemplateOrRedacted(value)
    ? `${quote}${name}${quote}${sep}${quote}${REDACTED}${quote}`
    : undefined;

// The last step before a prompt leaves: known secret values first (the workspace's declared
// secrets), then secrets by name, then secret shapes. Idempotent.
export function redactPrompt(text: string, known: KnownSecrets): string {
  let out = known.mask(text);
  out = out.replace(
    JSON_FIELD,
    (m, name: string, sep: string, value: string) => redactNamed(name, sep, value, '"') ?? m,
  );
  out = out.replace(HEADER_LINE, (m, name: string, sep: string, value: string) =>
    /^bearer\s/i.test(value) ? m : (redactNamed(name, sep, value, '') ?? m),
  );
  out = out.replace(BEARER, (_m, lead: string) => `${lead}${REDACTED}`);
  for (const p of PATTERNS) out = out.replace(p, REDACTED);
  return out;
}
