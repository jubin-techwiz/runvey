import type { BrowserNetworkEntry } from '@runvey/contracts';
import { isSensitiveName, isTemplateOrRedacted } from '../security/redact.ts';

// A recorded request made safe to put in a draft: browser noise dropped; every credential, cookie
// and sensitive field replaced by an empty {{variable}} the person fills in (a draft never holds a
// secret's value); and values an earlier response provided replaced by the variable that extracts
// them (the workflow gets those by itself, so they are not secrets to type). Ported from Stitch.

export type SecretKind = 'authorization' | 'basic' | 'cookie' | 'csrf' | 'apikey' | 'field';

export type SecretNames = {
  // The same (kind, hint) always gets the same name; a different one never collides.
  allocate(kind: SecretKind, hint?: string): string;
  // A fresh name nothing else uses, for values extracted from responses.
  reserve(base: string): string;
};

// Values an earlier response provided: get(raw) is the variable that extracts it. A Map is one.
export type KnownValues = { get(value: string): string | undefined };

const BASE_NAME: Record<Exclude<SecretKind, 'field'>, string> = {
  authorization: 'apiToken',
  basic: 'basicAuth',
  cookie: 'sessionCookie',
  csrf: 'csrfToken',
  apikey: 'apiKey',
};
// One variable per kind for these, whatever header carried it.
const ONE_PER_KIND = new Set<SecretKind>(['authorization', 'basic', 'cookie']);

export function createSecretNames(): SecretNames {
  const byKey = new Map<string, string>();
  const taken = new Set<string>();
  const fresh = (base: string) => {
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    taken.add(name);
    return name;
  };
  return {
    allocate(kind, hint = '') {
      const key = `${kind}:${ONE_PER_KIND.has(kind) ? '' : hint.toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing) return existing;
      const clean = hint.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
      const name = fresh(kind === 'field' ? clean || 'secret' : BASE_NAME[kind]);
      byKey.set(key, name);
      return name;
    },
    reserve: (base) => fresh(base || 'value'),
  };
}

// Headers a browser adds by itself: not part of the API's contract.
const NOISE_HEADERS = new Set([
  'cookie',
  'user-agent',
  'accept-encoding',
  'accept-language',
  'connection',
  'host',
  'referer',
  'origin',
  'content-length',
  'pragma',
  'cache-control',
  'upgrade-insecure-requests',
  'dnt',
  'priority',
  'te',
  'if-none-match',
  'if-modified-since',
]);
const isNoiseHeader = (name: string) =>
  NOISE_HEADERS.has(name) || name.startsWith(':') || name.startsWith('sec-');

// "keywords" and "monkey" contain "key" but are not credentials.
const BENIGN_KEY_WORDS = /keyword|keyboard|monkey|donkey|turkey|hockey|whiskey/gi;
// Names the shared rule misses: passphrases, card data, one-time codes.
const EXTRA_SECRET_NAME =
  /passphrase|new[_-]?pass|\bcvc\b|card[_-]?(?:number|no|num)\b|\bmfa|totp|\b2fa/i;
export const isSecretName = (name: string): boolean => {
  const n = name.replace(BENIGN_KEY_WORDS, '');
  return isSensitiveName(n) || EXTRA_SECRET_NAME.test(n);
};

// A JWT wherever it sits: a header, the query, the body, the path, inside longer text.
const JWT_IN_TEXT = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g;
// Unambiguous credential shapes in free text.
const STRONG_SHAPES = [
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/,
  /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/,
  /[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{1,200}:[^\s@/]{1,200}@/i,
];
// name = value, name: value, "name": "value": bounded, at a word boundary.
const NAMED_VALUE =
  /(?<![\w.-])["']?([A-Za-z_][\w.-]{0,63})["']?[ \t]{0,3}[:=][ \t]{0,3}("(?:[^"\\\n]|\\.){1,2000}"|'(?:[^'\\\n]|\\.){1,2000}'|[^\s,;&"'<>(){}[\]]{1,2000})/g;
// Bare numbers and booleans are settings (maxTokens: 1000) unless the name is narrowly secret.
const NUMERIC_SECRET =
  /pass(?:word|wd|code)?|pwd|secret|otp|pin\b|cvv|cvc|api[_-]?key|private[_-]?key/i;

// Whether text reads like it carries a credential: a known shape, or a value after a secret name
// ("password":"…" inside a GraphQL query, token=… in a log line).
export function readsLikeCredential(text: string): boolean {
  if (STRONG_SHAPES.some((re) => re.test(text))) return true;
  for (const m of text.matchAll(NAMED_VALUE)) {
    const name = m[1] ?? '';
    if (!isSecretName(name)) continue;
    const raw = m[2] ?? '';
    const value = /^["']/.test(raw) ? raw.slice(1, -1) : raw;
    if (isTemplateOrRedacted(value)) continue;
    if (/^(?:-?\d[\d.]*|true|false|null)$/i.test(value) && !NUMERIC_SECRET.test(name)) continue;
    return true;
  }
  return false;
}

// Analytics, consent and similar page cookies: not a sign-in.
const PAGE_COOKIE =
  /^(?:_ga|_gid|_gat|_gcl|_fbp|_fbc|__utm|_hj|ajs_|amplitude|mp_|optimizely|_pk_|intercom|cookie[_-]?consent|cookieconsent|optanonconsent|consent)/i;
export const sessionCookieNames = (names: string[] | undefined): string[] =>
  (names ?? []).filter((n) => !PAGE_COOKIE.test(n));

const MAX_BODY_CHARS = 50 * 1024;
const MAX_DEPTH = 25;
const BINARY_TYPE =
  /multipart\/|octet-stream|^(?:image|audio|video)\/|application\/(?:pdf|zip|gzip|x-tar)/i;
const hasTemplate = (s: string) => /\{\{[^}]*\}\}/.test(s);

const TOO_BIG = 'This call has a request body larger than 50 KB, which is not copied into a draft.';
const WAS_CUT =
  'Its request body was cut when it was recorded, so it is not copied into the draft. Add it by hand if you need it.';
const BINARY =
  'This call sends a file or binary body, which a draft cannot hold. Add it by hand if you need it.';
const UNSAFE_BODY =
  'This call has text in its body that reads like a credential (a password inside a query, for example), so the body is not copied into the draft.';
const UNSAFE_FORMAT =
  'This call has a request body in a format a draft cannot make safe to copy, because it may contain credentials.';

export type ShapeOptions = {
  // Values the person typed or the run used as secrets: wherever one appears, even inside longer
  // text, it becomes a secret variable.
  secretValues?: readonly string[];
  // Cookie names an earlier captured call set. When given, a cookie gets a placeholder only if it
  // is one of them (a cookie set before the capture can't be reproduced).
  sessionCookies?: ReadonlySet<string>;
};

export type ShapedRequest = {
  headers: Record<string, string>;
  body?: unknown;
  queryParams: Record<string, string>;
  // Secret variables it uses (the person fills them in).
  secretRefs: string[];
  // Variables from `known` it uses (an earlier response provides them).
  uses: string[];
  cookie?: { sets?: string[]; sends?: string[] };
  // Set when the body can't go in a draft: the call is listed unselected with this note.
  unselect?: string;
};

type Secret = (kind: SecretKind, hint?: string) => string;
type FromKnown = (value: string) => string | undefined;
type Scrub = (value: string, hint: string, whole: 'secret' | 'unsafe') => string;

export function shapeRequest(
  e: BrowserNetworkEntry,
  names: SecretNames,
  known: KnownValues = new Map(),
  options: ShapeOptions = {},
): ShapedRequest {
  const refs = new Set<string>();
  const uses = new Set<string>();
  const secret: Secret = (kind, hint) => {
    const n = names.allocate(kind, hint);
    refs.add(n);
    return `{{${n}}}`;
  };
  const fromKnown: FromKnown = (value) => {
    const variable = known.get(value);
    if (variable === undefined) return undefined;
    uses.add(variable);
    return `{{${variable}}}`;
  };
  const typed = [...new Set((options.secretValues ?? []).filter((v) => v.length >= 4))].sort(
    (a, b) => b.length - a.length,
  );
  let unsafe = false;
  // Checks by value that any string passes through: a typed value, a JWT, credential-like text.
  const scrub: Scrub = (value, hint, whole) => {
    if (hasTemplate(value)) return value;
    let out = value;
    for (const s of typed) {
      if (out.includes(s)) out = out.split(s).join(secret('field', 'typedSecret'));
    }
    out = out.replace(JWT_IN_TEXT, () => secret('field', hint || 'jwt'));
    if (out.length > 20 && readsLikeCredential(out)) {
      if (whole === 'secret') return secret('field', hint || 'secret');
      unsafe = true;
    }
    return out;
  };

  const headers: Record<string, string> = {};
  let contentType = '';
  for (const [raw, value] of Object.entries(e.requestHeaders ?? {})) {
    const name = raw.toLowerCase();
    if (name === 'content-type') contentType = value;
    if (isNoiseHeader(name) || name === 'set-cookie') continue;
    headers[name] = shapeHeader(name, value, secret, fromKnown, (v) => scrub(v, name, 'secret'));
  }

  const cookie: { sets?: string[]; sends?: string[] } = {};
  const sets = sessionCookieNames(e.cookies?.set);
  const sends = sessionCookieNames(e.cookies?.sent);
  if (sets.length) cookie.sets = sets;
  if (sends.length) {
    cookie.sends = sends;
    const earlier = options.sessionCookies;
    if (!earlier || sends.some((n) => earlier.has(n))) headers.cookie = secret('cookie');
  }

  const queryParams: Record<string, string> = {};
  try {
    new URL(e.url).searchParams.forEach((value, key) => {
      // An OAuth ?code= is a one-time credential.
      const secretName = isSecretName(key) || (/^code$/i.test(key) && value.length >= 8);
      queryParams[key] =
        fromKnown(value) ??
        (secretName && value && !hasTemplate(value)
          ? secret('field', key)
          : scrub(value, key, 'secret'));
    });
  } catch {}

  const shaped: ShapedRequest = {
    headers,
    queryParams,
    secretRefs: [],
    uses: [],
    ...(cookie.sets || cookie.sends ? { cookie } : {}),
  };
  const problem = bodyProblem(e, contentType);
  if (problem) shaped.unselect = problem;
  else if (e.requestBody) {
    const body = shapeBody(e.requestBody, contentType, secret, fromKnown, scrub);
    if (body.unselect || unsafe) shaped.unselect = body.unselect ?? UNSAFE_BODY;
    else if (body.value !== undefined) shaped.body = body.value;
  }
  shaped.secretRefs = [...refs];
  shaped.uses = [...uses];
  return shaped;
}

function shapeHeader(
  name: string,
  value: string,
  secret: Secret,
  fromKnown: FromKnown,
  scrub: (value: string) => string,
): string {
  if (hasTemplate(value)) return value;
  if (name === 'authorization' || name === 'proxy-authorization') {
    const m = /^(\S+)\s+(.+)$/.exec(value.trim());
    const scheme = m?.[1] ?? '';
    const credential = m?.[2] ?? value.trim();
    const lead = scheme ? `${scheme} ` : '';
    return `${lead}${fromKnown(credential) ?? secret(/^basic$/i.test(scheme) ? 'basic' : 'authorization')}`;
  }
  const known = fromKnown(value);
  if (known) return known;
  if (/csrf|xsrf/i.test(name)) return secret('csrf');
  if (/api[-_]?key/i.test(name)) return secret('apikey', name);
  if (isSecretName(name) && value) return secret('field', name);
  return scrub(value);
}

function bodyProblem(e: BrowserNetworkEntry, contentType: string): string | undefined {
  if (BINARY_TYPE.test(contentType)) return BINARY;
  if (!e.requestBody) return undefined;
  if (e.requestTruncated) return WAS_CUT;
  return e.requestBody.length > MAX_BODY_CHARS ? TOO_BIG : undefined;
}

function shapeBody(
  body: string,
  contentType: string,
  secret: Secret,
  fromKnown: FromKnown,
  scrub: Scrub,
): { value?: unknown; unselect?: string } {
  if (/x-www-form-urlencoded/i.test(contentType)) {
    const pairs: string[] = [];
    new URLSearchParams(body).forEach((value, key) => {
      const shaped =
        fromKnown(value) ??
        (isSecretName(key) && value && !hasTemplate(value)
          ? secret('field', key)
          : scrub(value, key, 'secret'));
      pairs.push(
        `${encodeURIComponent(key)}=${hasTemplate(shaped) ? shaped : encodeURIComponent(shaped)}`,
      );
    });
    return { value: pairs.join('&') };
  }
  const trimmed = body.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      return { value: shapeValue(JSON.parse(trimmed), false, 0, secret, fromKnown, scrub) };
    } catch {
      // Not JSON after all.
    }
  }
  // Any other text is kept only if nothing in it reads like a credential.
  const scrubbed = scrub(body, 'body', 'unsafe');
  return readsLikeCredential(scrubbed) ? { unselect: UNSAFE_FORMAT } : { value: scrubbed };
}

// `inherited`: this key or a parent's is sensitive, so every value beneath it is a secret.
function shapeValue(
  v: unknown,
  inherited: boolean,
  depth: number,
  secret: Secret,
  fromKnown: FromKnown,
  scrub: Scrub,
  key = '',
): unknown {
  // Deeper than any real payload: dropped rather than copied unchecked.
  if (depth > MAX_DEPTH) return null;
  if (Array.isArray(v))
    return v.map((item) => shapeValue(item, inherited, depth + 1, secret, fromKnown, scrub, key));
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, item]) => [
        k,
        shapeValue(item, inherited || isSecretName(k), depth + 1, secret, fromKnown, scrub, k),
      ]),
    );
  }
  if (typeof v === 'string') {
    if (!v || hasTemplate(v)) return v;
    return fromKnown(v) ?? (inherited ? secret('field', key) : scrub(v, key, 'unsafe'));
  }
  if (typeof v === 'number' && inherited) return secret('field', key);
  return v;
}

// A path segment that is the secret itself: an opaque value after password-reset, token, invite…
const SECRET_PATH_WORD =
  /passw|token|secret|reset|verify|invite|confirm|activate|magic|credential|api[-_]?key|session/i;

// A URL's path segments with any secret replaced by a variable: a JWT, a typed value, or the
// opaque value after a word like password-reset.
export function scrubPathSegments(
  segments: string[],
  names: SecretNames,
  secretValues: readonly string[] = [],
): { segments: string[]; secretRefs: string[] } {
  const refs = new Set<string>();
  const secret = () => {
    const n = names.allocate('field', 'pathToken');
    refs.add(n);
    return `{{${n}}}`;
  };
  const typed = secretValues.filter((v) => v.length >= 4);
  const out = segments.map((seg, i) => {
    if (!seg || hasTemplate(seg)) return seg;
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {}
    JWT_IN_TEXT.lastIndex = 0;
    if (typed.some((s) => decoded.includes(s)) || JWT_IN_TEXT.test(decoded)) return secret();
    const prev = segments[i - 1] ?? '';
    if (SECRET_PATH_WORD.test(prev) && seg.length >= 12 && /[A-Za-z]/.test(seg) && /\d/.test(seg))
      return secret();
    return seg;
  });
  JWT_IN_TEXT.lastIndex = 0;
  return { segments: out, secretRefs: [...refs] };
}
