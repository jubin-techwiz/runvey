import { isTemplateOrRedacted, REDACTED } from './redact.ts';

// Value-based masking. Masking by name can't catch a secret that was put somewhere unremarkable
// (X-Trace: {{apiToken}}), but the code that sent a request knows which secret values it used.
// Register them here and mask them out of anything shown or stored afterwards.
//
// Values sniffed from what was sent (register) must look like secrets: masking "keep-alive"
// everywhere would corrupt unrelated text. Values someone declared secret (registerDeclared) are
// masked whatever they look like, from 4 characters up; shorter ones rely on name-based masking.

const MIN_LENGTH = 8;
const MIN_DECLARED_LENGTH = 4;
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
  // The declared ones among them: when the set is full, sniffed values go first.
  private readonly declared = new Set<string>();
  private readonly maxValues: number | null;

  // maxValues null: no cap, for a prompt that must be scrubbed of every stored secret.
  constructor(opts: { maxValues?: number | null } = {}) {
    this.maxValues = opts.maxValues === undefined ? MAX_VALUES : opts.maxValues;
  }

  register(values: Iterable<unknown>): void {
    for (const v of values) if (typeof v === 'string' && looksLikeSecret(v)) this.add(v, false);
  }

  // Values of variables marked secret: masked even when short or a plain word ("letmein").
  registerDeclared(values: Iterable<unknown>): void {
    for (const v of values)
      if (typeof v === 'string' && v.length >= MIN_DECLARED_LENGTH && v.length <= MAX_LENGTH)
        this.add(v, true);
  }

  private add(v: string, declared: boolean): void {
    if (isTemplateOrRedacted(v)) return;
    this.known.delete(v);
    this.known.add(v);
    if (declared) this.declared.add(v);
    if (this.maxValues === null || this.known.size <= this.maxValues) return;
    // The oldest sniffed value, else the oldest of all.
    let drop: string | undefined;
    for (const k of this.known) {
      if (!this.declared.has(k)) {
        drop = k;
        break;
      }
    }
    drop ??= this.known.values().next().value as string;
    this.known.delete(drop);
    this.declared.delete(drop);
  }

  // Takes on every value another set registered (one request's secrets into the whole run's).
  absorb(other: KnownSecrets): void {
    for (const v of other.known) this.add(v, other.declared.has(v));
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
