import type { BrowserAction, ProposedVariable } from '@runvey/contracts';

// Variables proposed for what the person typed. A rule names it from the field's selector
// (password, email, username, phone, names, company, search, token) or from the value's shape
// (an email or URL); anything else is still offered, named after its field. A password field's
// value is already {{password}} in the step: it's proposed as a secret, with no value.

type Kind = ProposedVariable['kind'];

const BY_SELECTOR: Array<{ pattern: RegExp; kind: Kind }> = [
  { pattern: /password|passwd|pwd/i, kind: 'password' },
  { pattern: /e[-_]?mail/i, kind: 'email' },
  { pattern: /user[-_]?name/i, kind: 'username' },
  { pattern: /phone|mobile|tel/i, kind: 'phone' },
  { pattern: /first[-_]?name|fname/i, kind: 'firstName' },
  { pattern: /last[-_]?name|lname/i, kind: 'lastName' },
  { pattern: /company|organi[sz]ation|\borg\b/i, kind: 'company' },
  { pattern: /search|query/i, kind: 'searchQuery' },
  { pattern: /token|secret|api[-_]?key/i, kind: 'token' },
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_VALUE = /^https?:\/\/\S+$/i;
const SECRET_REF = /^\{\{(password\d*)\}\}$/;
const SECRET_KINDS = new Set<Kind>(['password', 'token']);

const LABELS: Record<Kind, string> = {
  email: 'Email',
  password: 'Password',
  username: 'Username',
  phone: 'Phone',
  firstName: 'First name',
  lastName: 'Last name',
  company: 'Company',
  searchQuery: 'Search',
  token: 'Token',
  url: 'URL',
  other: 'Typed value',
};

function kindOf(selector: string, value: string): Kind | undefined {
  if (value.trim().length < 3) return undefined;
  for (const rule of BY_SELECTOR) if (rule.pattern.test(selector)) return rule.kind;
  if (EMAIL.test(value)) return 'email';
  if (URL_VALUE.test(value)) return 'url';
  return undefined;
}

// A name from the field itself: #notes, [name="notes"], [formcontrolname="notes"].
function fieldName(selector: string): string {
  const m = /#([A-Za-z][\w-]*)|\[(?:name|formcontrolname)="([A-Za-z][\w.-]*)"\]/.exec(selector);
  return (m?.[1] ?? m?.[2] ?? 'value').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function detectVariables(actions: readonly BrowserAction[]): ProposedVariable[] {
  const proposals: ProposedVariable[] = [];
  const byValue = new Map<string, ProposedVariable>();
  const names = new Set<string>();
  const unique = (base: string) => {
    let name = base.slice(0, 120);
    for (let n = 2; names.has(name); n++) name = `${base.slice(0, 120)}${n}`;
    names.add(name);
    return name;
  };

  actions.forEach((action, index) => {
    if (action.type !== 'fill' && action.type !== 'type') return;
    if (!action.value) return;
    const secret = SECRET_REF.exec(action.value)?.[1];
    // One proposal per variable or value, used by every action that has it.
    const key = secret ? `secret:${secret}` : `value:${action.value}`;
    const seen = byValue.get(key);
    if (seen) {
      seen.actionIndexes.push(index);
      return;
    }
    let proposal: ProposedVariable;
    if (secret) {
      names.add(secret);
      proposal = {
        id: `variable-${secret}`,
        label: 'Password (kept secret: set it in the environment)',
        detected: true,
        kind: 'password',
        name: secret,
        secret: true,
        value: null,
        actionIndexes: [index],
      };
    } else {
      const kind = kindOf(action.selector, action.value);
      const name = unique(kind && kind !== 'url' ? kind : fieldName(action.selector));
      const isSecret = kind !== undefined && SECRET_KINDS.has(kind);
      proposal = {
        id: `variable-${name}`,
        label: isSecret
          ? `${LABELS[kind ?? 'other']} (kept secret: set it in the environment)`
          : `${LABELS[kind ?? 'other']}: ${action.value.slice(0, 60)}`,
        detected: kind !== undefined,
        kind: kind ?? 'other',
        name,
        secret: isSecret,
        // A value typed into a field that looks secret isn't sent back either.
        value: isSecret ? null : action.value,
        actionIndexes: [index],
      };
    }
    byValue.set(key, proposal);
    proposals.push(proposal);
  });
  return proposals;
}
