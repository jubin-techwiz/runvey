import { isTemplateOrRedacted, REDACTED } from './redact.ts';

// Value-based masking. Masking by name can't catch a secret that was put somewhere unremarkable
// (X-Trace: {{apiToken}}), but the code that sent a request knows which secret values it used.
// Register them here and mask them out of anything shown or stored afterwards.
//
// Short or ordinary-looking values are skipped: masking "keep-alive" or a 4-character value
// everywhere would corrupt unrelated text. Those rely on name-based masking.

const MIN_LENGTH = 8;
const MAX_LENGTH = 4096;
const MAX_VALUES = 200;

// Needs a digit, mixed case or a symbol, and must not be plain lowercase words joined by separators.
function looksLikeSecret(v: string): boolean {
  if (v.length < MIN_LENGTH || v.length > MAX_LENGTH || /\s/.test(v)) return false;
  if (/^[a-z]+(?:[/_.=+:-][a-z]+)*$/i.test(v) && v === v.toLowerCase()) return false;
  return /\d/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v)) || /[^A-Za-z0-9/_.=+:-]/.test(v);
}

export class KnownSecrets {
  private readonly known = new Set<string>();

  register(values: Iterable<unknown>): void {
    for (const v of values) {
      if (typeof v !== 'string' || isTemplateOrRedacted(v) || !looksLikeSecret(v)) continue;
      this.known.delete(v);
      this.known.add(v);
      if (this.known.size > MAX_VALUES)
        this.known.delete(this.known.values().next().value as string);
    }
  }

  // Takes on every value another set registered (one request's secrets into the whole run's).
  absorb(other: KnownSecrets): void {
    this.register(other.known);
  }

  // Replaces every registered value in a JSON-safe value. Returns the input itself when nothing matched.
  mask<T>(value: T): T {
    if (this.known.size === 0) return value;
    let text = JSON.stringify(value);
    if (text === undefined) return value;
    let changed = false;
    for (const secret of [...this.known].sort((a, b) => b.length - a.length)) {
      // Inside JSON text a value appears in its escaped form.
      for (const form of new Set([secret, JSON.stringify(secret).slice(1, -1)])) {
        if (text.includes(form)) {
          text = text.split(form).join(REDACTED);
          changed = true;
        }
      }
    }
    return changed ? (JSON.parse(text) as T) : value;
  }
}
