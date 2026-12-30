import type { ApiDraftCall, BrowserNetworkEntry, RecordedEvent } from '@runvey/contracts';
import { ApiDraft } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { describeEvent, eventsToActions } from '../../src/api-draft/actions.ts';
import { assertionsFor } from '../../src/api-draft/assertions.ts';
import { buildDraft, type CaptureAction } from '../../src/api-draft/build-draft.ts';
import { classifyEntry } from '../../src/api-draft/filter.ts';
import { applyHost, detectHosts } from '../../src/api-draft/hosts.ts';
import { keySegment } from '../../src/api-draft/json-path-key.ts';
import { createSecretNames, shapeRequest } from '../../src/api-draft/secrets.ts';
import { jsonFirst } from '../../src/execution/jsonpath.ts';

// Turning captured browser calls into a draft to review (port of Stitch t-api-draft-build): which
// calls are kept or hidden and why, which host is the API, how credentials and cookies become
// empty secret variables, how values chain from call to call, what is asserted, and how calls are
// grouped and named. Pure functions on fixture logs: no browser, no server.

let clock = 1_700_000_000_000;
const tick = () => {
  clock += 10;
  return clock;
};
type Over = Omit<Partial<BrowserNetworkEntry>, 'requestBody' | 'responseBody'> & {
  requestBody?: unknown;
  responseBody?: unknown;
};
const text = (v: unknown) => (v === undefined || typeof v === 'string' ? v : JSON.stringify(v));
const e = (url: string, over: Over = {}): BrowserNetworkEntry => {
  const { requestBody, responseBody, ...rest } = over;
  const entry: BrowserNetworkEntry = {
    url,
    method: 'GET',
    status: 200,
    timeMs: 5,
    startedAt: tick(),
    resourceType: 'fetch',
    responseHeaders: { 'content-type': 'application/json' },
    ...rest,
  };
  const req = text(requestBody);
  const res = text(responseBody);
  if (req !== undefined) entry.requestBody = req as string;
  if (res !== undefined) entry.responseBody = res as string;
  return entry;
};
const API = 'https://api.example.com';
const PAGE = 'https://app.example.com';
const draftOf = (
  entries: BrowserNetworkEntry[],
  over: Partial<Parameters<typeof buildDraft>[0]> = {},
) => buildDraft({ source: 'capture', entries, actions: [], typedValues: [], secrets: [], ...over });
// Built at run time: a JWT-shaped value in the source would read as a leaked credential.
const b64 = (v: string) => Buffer.from(v).toString('base64url');
const JWT = [
  b64('{"alg":"HS256"}'),
  b64('{"sub":"user-sentinel"}'),
  b64('signature-sentinel'),
].join('.');

describe('which calls a draft keeps', () => {
  const log = [
    e(`${PAGE}/`, { resourceType: 'document', responseHeaders: { 'content-type': 'text/html' } }),
    e(`${PAGE}/app.js`, { resourceType: 'script' }),
    e(`${PAGE}/logo.png`, { resourceType: 'image' }),
    e(`${PAGE}/font.woff2`, { resourceType: 'font' }),
    e(`${PAGE}/config.json`),
    e('https://www.google-analytics.com/g/collect'),
    e(`${API}/api/items`, { method: 'OPTIONS', status: 204 }),
    e(`${API}/api/login`, { method: 'POST' }),
    e(`${API}/api/customers`),
    e(`${API}/api/items`),
    e(`${API}/api/items/1`),
    e(`${API}/api/items/2`),
    e(`${API}/api/invoices`, { method: 'POST', status: 201 }),
    e(`${API}/api/invoices`, { method: 'POST', status: 201 }),
    ...[1, 2, 3, 4, 5].map(() => e(`${API}/api/poll`)),
    e(`${API}/api/legacy`, { resourceType: undefined }),
    e(`${PAGE}/old/logo.png`, {
      resourceType: undefined,
      responseHeaders: { 'content-type': 'image/png' },
    }),
    e('data:image/gif;base64,R0lGOD', { resourceType: 'image' }),
    e('chrome-extension://abc/x.js', { resourceType: 'script' }),
  ];
  const seen = new Set<string>();
  const classified = log.map((x) => ({ url: x.url, method: x.method, ...classifyEntry(x, seen) }));
  const at = (url: string, method = 'GET', nth = 0) =>
    classified.filter((c) => c.url === url && c.method === method)[nth];

  it('keeps API calls and hides the rest with a reason', () => {
    expect(at(`${API}/api/login`, 'POST')?.keep).toBe(true);
    for (const p of ['/api/customers', '/api/items', '/api/items/1', '/api/items/2'])
      expect(at(API + p)?.keep).toBe(true);
    for (const p of ['/', '/app.js', '/logo.png', '/font.woff2'])
      expect(at(PAGE + p)?.hiddenReason).toBe('asset');
    expect(at('https://www.google-analytics.com/g/collect')?.hiddenReason).toBe('analytics');
    expect(at(`${API}/api/items`, 'OPTIONS')?.hiddenReason).toBe('preflight');
  });

  it('keeps a repeated GET once, but two POSTs are two calls', () => {
    expect(at(`${API}/api/poll`, 'GET', 0)?.keep).toBe(true);
    for (const n of [1, 2, 3, 4])
      expect(at(`${API}/api/poll`, 'GET', n)?.hiddenReason).toBe('duplicate');
    expect(at(`${API}/api/invoices`, 'POST', 0)?.keep).toBe(true);
    expect(at(`${API}/api/invoices`, 'POST', 1)?.keep).toBe(true);
  });

  it('judges an entry with no resource type by its answer, and hides non-web URLs', () => {
    expect(at(`${API}/api/legacy`)?.keep).toBe(true);
    expect(at(`${PAGE}/old/logo.png`)?.hiddenReason).toBe('asset');
    expect(at('data:image/gif;base64,R0lGOD')?.hiddenReason).toBe('non-http');
    expect(at('chrome-extension://abc/x.js')?.hiddenReason).toBe('non-http');
  });

  it('picks the API host from the traffic, not the page host', () => {
    const hosts = detectHosts(log);
    const by = (o: string) => hosts.find((h) => h.origin === o);
    expect(hosts[0]?.origin).toBe(API);
    expect(by(API)).toMatchObject({ selected: true });
    expect(by(API)?.variable).toBeUndefined();
    expect(by(API)?.calls).toBeGreaterThanOrEqual(9);
    expect(by(PAGE)).toMatchObject({ selected: false, calls: 1, variable: 'baseUrl2' });
    expect(hosts.at(-1)).toMatchObject({
      origin: 'https://www.google-analytics.com',
      selected: false,
    });

    const mapped = applyHost(`${API}/api/items?page=2&sort=name`, hosts);
    expect(mapped).toMatchObject({
      path: '/api/items',
      queryParams: { page: '2', sort: 'name' },
      included: true,
    });
    const second = hosts.map((h) => (h.origin === PAGE ? { ...h, selected: true } : h));
    expect(applyHost(`${PAGE}/config.json`, second).path).toBe('{{baseUrl2}}/config.json');
    expect(applyHost(`${PAGE}/config.json`, hosts).included).toBe(false);
  });
});

describe('credentials, cookies and bodies', () => {
  const [S1, S2, S3, S4, S5] = [1, 2, 3, 4, 5].map((n) => `SECRET-SENTINEL-${n}`) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const names = createSecretNames();
  const login = shapeRequest(
    e(`${API}/api/login?api_key=${S4}&next=%2Fhome`, {
      method: 'POST',
      requestHeaders: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'Mozilla',
        referer: 'x',
        'sec-fetch-mode': 'cors',
        'x-requested-with': 'XMLHttpRequest',
      },
      requestBody: {
        email: 'a@b.co',
        password: S1,
        keywords: 'red shoes',
        nested: { client_secret: S5 },
      },
      cookies: { sent: [], set: ['sid'] },
    }),
    names,
  );
  const later = shapeRequest(
    e(`${API}/api/customers`, {
      requestHeaders: { authorization: `Bearer ${S2}`, 'x-csrf-token': S3, accept: '*/*' },
      cookies: { sent: ['sid'], set: [] },
    }),
    names,
  );

  it('turns sensitive fields, parameters and headers into secret variables', () => {
    expect(login.body).toEqual({
      email: 'a@b.co',
      password: '{{password}}',
      keywords: 'red shoes',
      nested: { client_secret: '{{client_secret}}' },
    });
    expect(login.queryParams).toEqual({ api_key: '{{api_key}}', next: '/home' });
    expect(Object.keys(login.headers).sort()).toEqual([
      'accept',
      'content-type',
      'x-requested-with',
    ]);
    expect(login.cookie).toEqual({ sets: ['sid'] });
    expect(later.headers).toMatchObject({
      authorization: 'Bearer {{apiToken}}',
      'x-csrf-token': '{{csrfToken}}',
      cookie: '{{sessionCookie}}',
    });
    expect(later.cookie).toEqual({ sends: ['sid'] });
    expect([...later.secretRefs].sort()).toEqual(['apiToken', 'csrfToken', 'sessionCookie']);
    expect([...login.secretRefs].sort()).toEqual(['api_key', 'client_secret', 'password']);
    const all = JSON.stringify([login, later]);
    for (const s of [S1, S2, S3, S4, S5]) expect(all).not.toContain(s);
  });

  it('keeps one variable per credential kind, and Basic credentials get their own', () => {
    const again = shapeRequest(
      e(`${API}/api/x`, { requestHeaders: { authorization: 'Bearer OTHER' } }),
      names,
    );
    expect(again.headers.authorization).toBe('Bearer {{apiToken}}');
    const pair = Buffer.from('user:pw').toString('base64');
    const basic = shapeRequest(
      e(`${API}/api/x`, { requestHeaders: { authorization: `Basic ${pair}` } }),
      createSecretNames(),
    );
    expect(basic.headers.authorization).toBe('Basic {{basicAuth}}');
    expect(JSON.stringify(basic)).not.toContain(pair);
  });

  it('uses the variable an earlier response provided instead of a secret', () => {
    const known = new Map([['issued-by-login', 'token']]);
    const chained = shapeRequest(
      e(`${API}/api/me`, {
        requestHeaders: { authorization: 'Bearer issued-by-login' },
        requestBody: { ref: 'issued-by-login' },
      }),
      createSecretNames(),
      known,
    );
    expect(chained.headers.authorization).toBe('Bearer {{token}}');
    expect(chained.body).toEqual({ ref: '{{token}}' });
    expect(chained.secretRefs).toEqual([]);
    expect(chained.uses).toEqual(['token']);
  });

  it('replaces sensitive form fields, and leaves out bodies a draft cannot hold', () => {
    const form = shapeRequest(
      e(`${API}/api/form`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/x-www-form-urlencoded' },
        requestBody: `user=a&password=${S1}`,
      }),
      createSecretNames(),
    );
    expect(form.body).toBe('user=a&password={{password}}');
    expect(JSON.stringify(form)).not.toContain(S1);
    for (const ct of ['multipart/form-data; boundary=x', 'application/octet-stream']) {
      const r = shapeRequest(
        e(`${API}/api/up`, {
          method: 'POST',
          requestHeaders: { 'content-type': ct },
          requestBody: 'raw-bytes',
        }),
        createSecretNames(),
      );
      expect(r.unselect).toEqual(expect.any(String));
      expect(r.body).toBeUndefined();
    }
    const big = shapeRequest(
      e(`${API}/api/big`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/json' },
        requestBody: { blob: 'x'.repeat(60_000) },
      }),
      createSecretNames(),
    );
    expect(big.unselect).toEqual(expect.any(String));
    const cut = shapeRequest(
      e(`${API}/api/cut`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/json' },
        requestBody: '{"a":"b',
        requestTruncated: true,
      }),
      createSecretNames(),
    );
    expect(cut.unselect).toEqual(expect.any(String));
  });
});

describe('a whole draft: log in, list customers, create and send an invoice', () => {
  const ISSUED = 'tok_abcdef123456';
  const CUST = 'cus_9001';
  const INV = 'inv_77001';
  const UUID = '6f1c2b3a-1111-4222-8333-444455556666';
  const PW = 'SECRET-SENTINEL-PW';
  const flow: BrowserNetworkEntry[] = [];
  const acts: CaptureAction[] = [];
  const bearer = { authorization: `Bearer ${ISSUED}`, 'content-type': 'application/json' };
  const cookie = { sent: ['sid'], set: [] };
  flow.push(e(`${API}/api/config`, { responseBody: { theme: 'dark' } }));
  flow.push(e(`${PAGE}/assets/logo.png`, { resourceType: 'image' }));
  acts.push({ key: 'a1', label: 'Open /login', at: clock + 1 });
  flow.push(e(`${API}/api/login`, { method: 'OPTIONS', status: 204 }));
  flow.push(
    e(`${API}/api/login`, {
      method: 'POST',
      requestHeaders: { 'content-type': 'application/json' },
      requestBody: { email: 'a@b.co', password: PW },
      responseBody: { token: ISSUED, user: { name: 'A' } },
      cookies: { sent: [], set: ['sid'] },
    }),
  );
  flow.push(
    e(`${API}/api/customers`, {
      requestHeaders: bearer,
      cookies: cookie,
      responseBody: {
        customers: [{ id: CUST, name: 'Acme' }],
        total: 1,
        generatedAt: '2026-11-04T10:00:00Z',
      },
    }),
  );
  flow.push(e('https://www.google-analytics.com/g/collect', { method: 'POST' }));
  flow.push(e(`${PAGE}/config.json`, { responseBody: { a: 1 } }));
  acts.push({ key: 'a2', label: 'Click “New invoice”', at: clock + 1 });
  flow.push(
    e(`${API}/api/customers`, {
      requestHeaders: bearer,
      cookies: cookie,
      responseBody: { customers: [], total: 1 },
    }),
  );
  flow.push(
    e(`${API}/api/invoices`, {
      method: 'POST',
      status: 201,
      requestHeaders: bearer,
      requestBody: { customerId: CUST, amount: 10, limit: 20 },
      responseBody: { id: INV, uuid: UUID, createdAt: '2026-11-04T10:00:01Z' },
      cookies: cookie,
    }),
  );
  acts.push({ key: 'a3', label: 'Click “Send”', at: clock + 1 });
  flow.push(
    e(`${API}/api/invoices/${INV}/send`, {
      method: 'POST',
      requestHeaders: bearer,
      requestBody: {},
      responseBody: { sent: true },
      cookies: cookie,
    }),
  );
  flow.push(
    e(`${API}/api/reports`, {
      requestHeaders: bearer,
      status: 500,
      responseBody: { error: 'boom' },
      cookies: cookie,
    }),
  );
  flow.push(
    e(`${API}/api/invoices/${INV}`, {
      requestHeaders: bearer,
      responseBody: { id: INV, status: 'sent' },
    }),
  );
  const draft = draftOf(flow, { actions: acts, sourceName: 'Invoice flow' });
  const byName = (name: string) => draft.calls.find((c) => c.name === name) as ApiDraftCall;
  const shown = draft.calls.filter((c) => c.include);

  it('is a valid draft: time-ordered ids c1…, assets left out', () => {
    expect(() => ApiDraft.parse(draft)).not.toThrow();
    expect(draft.calls.map((c) => c.id)).toEqual(draft.calls.map((_, i) => `c${i + 1}`));
    expect(draft.calls.some((c) => c.path.includes('logo.png'))).toBe(false);
    expect(draft.calls).toHaveLength(11);
  });

  it('names calls <Verb> <resource> and groups them by the action before them', () => {
    expect(shown.map((c) => c.name)).toEqual([
      'List config',
      'Log in',
      'List customers',
      'Create invoice',
      'Send invoice',
      'Get invoice',
    ]);
    expect(shown.map((c) => c.group.label)).toEqual([
      'Page load',
      'Open /login',
      'Open /login',
      'Click “New invoice”',
      'Click “Send”',
      'Click “Send”',
    ]);
    expect(shown[0]?.group.key).toBe('page-load');
  });

  it('lists hidden calls with their reason, and a second host keeps its variable', () => {
    for (const r of ['preflight', 'analytics', 'duplicate', 'other-host'])
      expect(draft.calls.some((c) => c.hiddenReason === r && !c.include)).toBe(true);
    const other = draft.calls.find((c) => c.hiddenReason === 'other-host');
    expect(other).toMatchObject({ host: PAGE, path: '{{baseUrl2}}/config.json' });
    expect(shown.every((c) => c.path.startsWith('/'))).toBe(true);
    expect(byName('Log in').path).toBe('/api/login');
  });

  it('chains the login token, a customer id and the new invoice id', () => {
    const loginCall = byName('Log in');
    const cust = byName('List customers');
    const inv = byName('Create invoice');
    const send = byName('Send invoice');
    expect(cust.headers.authorization).toBe('Bearer {{token}}');
    expect(loginCall.extracts).toEqual([{ variable: 'token', jsonPath: '$.token' }]);
    expect(cust.dependsOn).toEqual([loginCall.id]);
    // An extracted token is not a secret to type; the password is.
    expect(draft.variables.some((v) => v.name === 'token')).toBe(false);
    expect(draft.variables).toContainEqual({ name: 'password', value: '', secret: true });
    expect(cust.secretRefs).not.toContain('apiToken');
    expect(loginCall.secretRefs).toEqual(['password']);
    // A short number (limit=20) is left alone.
    expect(inv.body).toMatchObject({ customerId: '{{customerId}}', limit: 20 });
    expect(cust.extracts).toContainEqual({ variable: 'customerId', jsonPath: '$.customers[0].id' });
    expect(inv.dependsOn).toContain(cust.id);
    expect(send.path).toBe('/api/invoices/{{invoiceId}}/send');
    expect(byName('Get invoice').path).toBe('/api/invoices/{{invoiceId}}');
    expect(inv.extracts).toContainEqual({ variable: 'invoiceId', jsonPath: '$.id' });
    expect(send.dependsOn).toContain(inv.id);
  });

  it('asserts the recorded status and the response shape, never a value', () => {
    const cust = byName('List customers');
    expect(cust.assertions[0]).toMatchObject({ type: 'status', expected: 200 });
    expect(cust.assertions).toContainEqual(
      expect.objectContaining({ type: 'jsonpath', jsonPath: '$.customers', op: 'exists' }),
    );
    expect(byName('Create invoice').assertions[0]).toMatchObject({ expected: 201 });
    const assertions = JSON.stringify(draft.calls.map((c) => c.assertions));
    for (const v of [UUID, INV, CUST, '2026-11-04']) expect(assertions).not.toContain(v);
  });

  it('lists a call that failed when recorded unselected, with a note', () => {
    const failed = draft.calls.find((c) => c.recordedStatus === 500);
    expect(failed).toMatchObject({ include: false });
    expect(failed?.hiddenReason).toBeUndefined();
    expect(failed?.note).toMatch(/500/);
  });

  it('carries its source and hosts, and holds neither the password nor the token', () => {
    expect(draft).toMatchObject({ source: 'capture', sourceName: 'Invoice flow' });
    expect(draft.hosts[0]).toMatchObject({ origin: API, selected: true });
    expect(draft.variables.some((v) => v.name === 'baseUrl')).toBe(false);
    expect(JSON.stringify(draft)).not.toContain(PW);
    const withoutExtracts = draft.calls.map((c) => ({ ...c, extracts: [] }));
    expect(JSON.stringify(withoutExtracts)).not.toContain(ISSUED);
  });

  it('from a stored run: no chaining, status checks only, and says so', () => {
    const reduced = draftOf(flow, {
      actions: acts,
      source: 'latest-run',
      reducedQuality: true,
      truncated: true,
    });
    expect(reduced.calls.some((c) => c.extracts.length || c.dependsOn.length)).toBe(false);
    expect(reduced.calls.every((c) => c.assertions.every((a) => a.type === 'status'))).toBe(true);
    const codes = reduced.warnings.map((w) => w.code);
    expect(codes).toContain('reduced-quality');
    expect(codes).toContain('truncated');
  });

  it('numbers a repeated name, and has no cookie warning without cookies', () => {
    expect(
      draftOf([e(`${API}/api/customers?page=1`), e(`${API}/api/customers?page=2`)]).calls.map(
        (c) => c.name,
      ),
    ).toEqual(['List customers', 'List customers 2']);
    expect(
      draftOf([e(`${API}/api/a`), e(`${API}/api/b`)]).warnings.some(
        (w) => w.code === 'cookie-session',
      ),
    ).toBe(false);
  });
});

describe('assertions and labels', () => {
  it('every path a check uses reaches its key; a key a path cannot name is left out', () => {
    const body = { "it's": 1, 'back\\slash': 2, 'trailing\\': 3, 'a]b': 4, 'c[d': 5, ok: 6 };
    const paths = assertionsFor(200, body, false)
      .slice(1)
      .map((a) => (a.type === 'jsonpath' ? a.jsonPath : ''));
    expect(paths).toHaveLength(4);
    for (const p of paths) expect(jsonFirst(body, p)).toBeDefined();
    expect(keySegment('a]b')).toBeNull();
    expect(keySegment('c[d')).toBeNull();
    expect(keySegment('ok')).toBe('.ok');
    expect(keySegment('x\\')).toBe("['x\\\\']");
  });

  it('checks only stable top-level keys exist', () => {
    const uuid = '6f1c2b3a-1111-4222-8333-444455556666';
    const list = assertionsFor(
      200,
      {
        id: 'inv_77001',
        createdAt: '2026-11-04T10:00:00Z',
        items: [1],
        [uuid]: 1,
        '1730000000000': 2,
        name: 'x',
      },
      false,
    );
    expect(list[0]).toMatchObject({ type: 'status', expected: 200 });
    expect(list).toContainEqual(expect.objectContaining({ jsonPath: '$.items', op: 'exists' }));
    const all = JSON.stringify(list);
    expect(all).not.toContain(uuid);
    expect(all).not.toContain('1730000000000');
    expect(all).not.toContain('2026-11-04T');
    expect(list.slice(1).every((a) => a.type === 'jsonpath' && a.op === 'exists')).toBe(true);
    expect(assertionsFor(204, undefined, false)).toHaveLength(1);
    expect(assertionsFor(200, [1, 2], false)).toHaveLength(1);
    expect(assertionsFor(200, { a: 1 }, true)).toHaveLength(1);
  });

  const ev = (over: Partial<RecordedEvent>): RecordedEvent => ({
    seq: 0,
    type: 'click',
    at: 1,
    url: 'https://app.example.com/login?token=URL-SECRET-1',
    removed: false,
    screenshot: false,
    ...over,
  });

  it('labels a navigation by its path only and a click by what it points at', () => {
    expect(describeEvent(ev({ type: 'navigate' }))).toBe('Open /login');
    expect(describeEvent(ev({ selector: 'button:has-text("Send")' }))).toBe('Click “Send”');
    expect(describeEvent(ev({ selector: '[aria-label="New invoice"]' }))).toBe(
      'Click “New invoice”',
    );
    expect(describeEvent(ev({ selector: 'text=Save' }))).toBe('Click “Save”');
    expect(describeEvent(ev({ selector: '#save-btn' }))).toMatch(/^Click “save-btn”/);
  });

  it('never puts a typed or chosen value in a label', () => {
    for (const type of ['fill', 'select'] as const)
      expect(
        describeEvent(ev({ type, selector: '#password', value: 'SECRET-SENTINEL-TYPED' })),
      ).not.toContain('SECRET');
    expect(describeEvent(ev({ type: 'fill', selector: '#password', value: 'x' }))).toBe(
      'Fill “password”',
    );
  });

  it('skips removed events, keeps order keys and times, and cuts long labels', () => {
    const actions = eventsToActions([
      ev({ seq: 0, type: 'navigate', at: 5 }),
      ev({ seq: 1, removed: true }),
      ev({ seq: 2, selector: `text=${'x'.repeat(70)}`, at: 9 }),
    ]);
    expect(actions.map((a) => [a.key, a.at, a.label.length <= 60])).toEqual([
      ['0', 5, true],
      ['2', 9, true],
    ]);
  });
});

describe('secrets never reach a draft', () => {
  it('a draft never contains a secret', () => {
    const L1 = 'LEAK-ONE-reset-token-9f8e7d6c';
    const L2 = 'LEAK-TWO-oauth-code-1a2b3c4d';
    const L3 = 'LEAK-THREE-passphrase';
    const L4 = 'LEAK-FOUR-card-4242424242424242';
    const L5 = 'LEAK-FIVE-graphql-pw';
    const L6 = 'LEAK-SIX-typed-hunter2';
    const L7 = 'LEAK-SEVEN-rpc-pw';
    const L8 = 'LEAK-EIGHT-run-secret';
    const draft = buildDraft({
      source: 'recording',
      actions: [],
      typedValues: [L6, L7],
      secrets: [L8],
      entries: [
        e(`${API}/api/password-reset/${L1}`, {
          method: 'POST',
          requestHeaders: { 'content-type': 'application/json', 'x-access': JWT },
          requestBody: {
            passphrase: L3,
            newPass: `${L3}2`,
            cvc: '123',
            card_number: L4,
            mfaCode: '123456',
            note: 'hello',
          },
        }),
        e(`${API}/api/oauth/callback?code=${L2}&state=abcdef0123456789xyz&page=2`),
        e(`${API}/graphql`, {
          method: 'POST',
          requestHeaders: { 'content-type': 'application/json' },
          requestBody: { query: `mutation { login(email:"a@b.co", password:"${L5}") { token } }` },
        }),
        e(`${API}/rpc`, {
          method: 'POST',
          requestHeaders: { 'content-type': 'application/json' },
          requestBody: { method: 'login', params: ['alice', L7] },
        }),
        e(`${API}/api/search`, {
          method: 'POST',
          requestHeaders: { 'content-type': 'application/json' },
          requestBody: { q: `find ${L6} please`, other: L6 },
        }),
        e(`${API}/api/notes?ref=${JWT}`, {
          method: 'POST',
          requestHeaders: { 'content-type': 'text/plain', 'x-run': `run ${L8} here` },
          requestBody: `token is ${JWT} and ${L8}`,
        }),
      ],
    });
    const all = JSON.stringify(draft);
    for (const v of [L1, L2, L3, L4, L5, L6, L7, L8, JWT]) expect(all).not.toContain(v);
    const call = (part: string) => draft.calls.find((c) => c.path.includes(part));
    // The harmless parts are kept.
    expect(call('password-reset')?.body).toMatchObject({ note: 'hello' });
    expect(call('callback')?.queryParams.page).toBe('2');
    // A typed value became a secret to fill in, also inside longer text.
    expect(draft.variables.some((v) => v.secret && v.value === '')).toBe(true);
    expect(JSON.stringify(call('/api/search')?.body)).toContain('{{');
    expect(call('/api/notes')?.headers['x-run']).toMatch(/^run \{\{\w+\}\} here$/);
  });

  it('a cookie-session login is explained, not reproduced', () => {
    const SESSION = 'SESSION-VALUE-SENTINEL';
    const draft = draftOf([
      e(`${API}/api/login`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/json' },
        requestBody: { email: 'a@b.co' },
        responseBody: { ok: true },
        responseHeaders: { 'content-type': 'application/json', 'set-cookie': `sid=${SESSION}` },
        cookies: { sent: [], set: ['sid', '_ga'] },
      }),
      e(`${API}/api/orders`, { cookies: { sent: ['sid', '_ga'], set: [] } }),
      e(`${API}/api/profile`, { cookies: { sent: ['sid'], set: [] } }),
    ]);
    const [login, orders, profile] = draft.calls;
    expect(login?.name).toBe('Log in');
    expect(login?.cookie).toEqual({ sets: ['sid'] });
    // The cookie is a placeholder the person fills in, never a copied value.
    expect(orders?.headers.cookie).toBe('{{sessionCookie}}');
    expect(profile?.headers.cookie).toBe('{{sessionCookie}}');
    expect(draft.variables).toContainEqual({ name: 'sessionCookie', value: '', secret: true });
    const warning = draft.warnings.find((w) => w.code === 'cookie-session');
    expect(warning?.message).toContain('sid');
    expect(warning?.message).not.toContain('_ga');
    expect(warning?.message).toMatch(/does not copy cookies/);
    expect(warning?.callIds).toEqual([login?.id, orders?.id, profile?.id]);
    expect(JSON.stringify(draft)).not.toContain(SESSION);
    expect(JSON.stringify(draft)).not.toMatch(/set-cookie/i);
  });

  it('only a session cookie needs a placeholder', () => {
    const analytics = draftOf([
      e(`${API}/api/a`, { cookies: { sent: ['_ga', '_gid', 'cookieconsent_status'], set: [] } }),
      e(`${API}/api/b`, { cookies: { sent: ['_ga'], set: [] } }),
    ]);
    expect(analytics.calls.every((c) => !c.headers.cookie)).toBe(true);
    expect(analytics.variables.some((v) => v.name === 'sessionCookie')).toBe(false);
    expect(analytics.warnings.some((w) => w.code === 'cookie-session')).toBe(false);
    // A cookie set before the capture began is noted, with no placeholder.
    const before = draftOf([e(`${API}/api/a`, { cookies: { sent: ['sid'], set: [] } })]);
    expect(before.calls[0]?.headers.cookie).toBeUndefined();
    expect(before.calls[0]?.cookie?.sends).toEqual(['sid']);
    expect(before.variables.some((v) => v.name === 'sessionCookie')).toBe(false);
  });
});

describe('the API host and chaining across hosts', () => {
  const SPA = 'https://spa.example.com';
  const SPA_ISSUED = 'tok_SPA_abcdef123456';
  const LOP_ISSUED = 'tok_LOP_abcdef123456';
  it('prefers the host with writes, credentials and API paths over plain GETs', () => {
    const draft = draftOf([
      e(`${SPA}/assets/config.json`),
      e(`${SPA}/i18n/en.json`),
      e(`${SPA}/i18n/de.json`),
      e(`${SPA}/env.json`),
      e(`${API}/v1/session`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/json' },
        requestBody: { u: 'a' },
        responseBody: { token: SPA_ISSUED },
      }),
      e(`${API}/v1/orders`, {
        requestHeaders: { authorization: `Bearer ${SPA_ISSUED}` },
        responseBody: { orders: [{ id: 'ord_20001' }] },
      }),
      e(`${API}/v1/orders/ord_20001`, {
        requestHeaders: { authorization: `Bearer ${SPA_ISSUED}` },
      }),
    ]);
    expect(draft.hosts[0]).toMatchObject({ origin: API, selected: true });
    expect(draft.calls.filter((c) => c.include)).toHaveLength(3);
  });

  it('chains calls on a host that is not selected yet', () => {
    const draft = draftOf([
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((n) => e(`${SPA}/${n}.json`)),
      e(`${API}/x/login`, {
        method: 'POST',
        requestHeaders: { 'content-type': 'application/json' },
        requestBody: { u: 'a' },
        responseBody: { token: LOP_ISSUED },
      }),
      e(`${API}/x/list`, { requestHeaders: { authorization: `Bearer ${LOP_ISSUED}` } }),
    ]);
    const list = draft.calls.find((c) => c.path.includes('/x/list'));
    const login = draft.calls.find((c) => c.path.includes('/x/login'));
    expect(list?.headers.authorization).toBe('Bearer {{token}}');
    expect(login?.extracts.some((x) => x.variable === 'token')).toBe(true);
    expect(list?.dependsOn).toContain(login?.id);
    expect(JSON.stringify(draft)).not.toContain(LOP_ISSUED);
  });
});

describe('a draft has a size limit', () => {
  it('holds at most 200 calls, and says when it left some out', () => {
    const draft = draftOf(Array.from({ length: 250 }, (_, i) => e(`${API}/api/items/${i + 1000}`)));
    expect(draft.calls).toHaveLength(200);
    expect(draft.calls.at(-1)?.id).toBe('c200');
    expect(draft.warnings.find((w) => w.code === 'truncated')?.message).toMatch(/200/);
    expect(() => ApiDraft.parse(draft)).not.toThrow();
  });
});
