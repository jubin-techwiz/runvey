import {
  type BrowserAction,
  type BrowserNetworkEntry,
  PASSWORD_MASK,
  type RecordedEvent,
  RecordingReview,
} from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { detectAssertions } from '../../src/recorder/assertion-detector.ts';
import { detectExtracts } from '../../src/recorder/extract-detector.ts';
import { detectVariables } from '../../src/recorder/variable-detector.ts';
import {
  buildRecordingReview,
  generateBrowserStep,
  OVERLAY_PANELS,
} from '../../src/recorder/workflow-generator.ts';

// The review turns a recording into a browser step and proposals, by rules. These run on fixture
// event lists and network logs: no browser.

const SITE = 'https://shop.example';
const PASSWORD = 'Hunter2-Very-Secret';
const T0 = 1_800_000_000_000;

type Ev = Partial<RecordedEvent> & Pick<RecordedEvent, 'type'>;
const events = (...list: Ev[]): RecordedEvent[] =>
  list.map((e, seq) => ({
    seq,
    url: `${SITE}/`,
    at: T0 + seq * 1000,
    removed: false,
    screenshot: false,
    ...e,
  }));
const nav = (path: string): Ev => ({ type: 'navigate', url: `${SITE}${path}` });
const click = (selector: string, over: Partial<RecordedEvent> = {}): Ev => ({
  type: 'click',
  selector,
  ...over,
});
const fill = (selector: string, value: string, over: Partial<RecordedEvent> = {}): Ev => ({
  type: 'fill',
  selector,
  value,
  ...over,
});
const call = (over: Partial<BrowserNetworkEntry>): BrowserNetworkEntry => ({
  url: `${SITE}/api/x`,
  method: 'GET',
  status: 200,
  timeMs: 40,
  startedAt: T0,
  resourceType: 'fetch',
  ...over,
});
const actionsOf = (list: RecordedEvent[], network: BrowserNetworkEntry[] = []) =>
  generateBrowserStep(list, `${SITE}/login`, { network }).browser.actions;
const types = (actions: BrowserAction[]) => actions.map((a) => a.type);

describe('the browser step from a recording', () => {
  it('consecutive redirects collapse to one navigate', () => {
    const actions = actionsOf(
      events(nav('/login'), nav('/sso/authorize?code=one-time'), nav('/app'), click('#menu')),
    );
    expect(actions[0]).toEqual({ type: 'navigate', url: `${SITE}/login`, waitUntil: 'load' });
    expect(actions.filter((a) => a.type === 'navigate')).toHaveLength(1);
  });

  it('starts at the start URL when the recording has no navigation first', () => {
    const actions = actionsOf(events(click('#menu')));
    expect(actions[0]).toEqual({ type: 'navigate', url: `${SITE}/login`, waitUntil: 'load' });
  });

  it('click then navigate becomes click plus waitForNavigation', () => {
    const actions = actionsOf(events(nav('/'), click('#go'), nav('/next')));
    expect(types(actions)).toEqual(['navigate', 'click', 'waitForNavigation']);
    expect(actions[2]).toEqual({ type: 'waitForNavigation', waitUntil: 'load' });
  });

  it('the action after a navigation waits for its selector', () => {
    const actions = actionsOf(
      events(
        nav('/'),
        fill('#q', 'boots'),
        click('#go', { fallbackSelectors: ['role=button[name="Go"]'] }),
        nav('/results'),
        click('#first'),
      ),
    );
    expect(types(actions)).toEqual([
      'navigate',
      'fill', // straight after a navigate: goto already waited for the page
      'click',
      'waitForNavigation',
      'waitForSelector',
      'click',
    ]);
    expect(actions[4]).toEqual({
      type: 'waitForSelector',
      selector: '#first',
      state: 'visible',
      timeoutMs: 30_000,
    });
    expect(actions[2]).toMatchObject({ fallbackSelectors: ['role=button[name="Go"]'] });
    // Natural pacing replays the recorded pauses (300 ms to 5 s).
    expect(actions[1]).toMatchObject({ pauseBeforeMs: 1000 });
  });

  it('a mat-option click waits for the overlay', () => {
    const option = 'mat-option:has-text("Pro")';
    const actions = actionsOf(
      events(nav('/'), click('mat-select#plan'), click(option), click('button.save')),
    );
    expect(types(actions)).toEqual([
      'navigate',
      'click',
      'waitForSelector',
      'waitForSelector',
      'click',
      'waitForSelector',
      'click',
    ]);
    expect(actions[2]).toEqual({
      type: 'waitForSelector',
      selector: OVERLAY_PANELS,
      state: 'visible',
      timeoutMs: 8000,
    });
    const scoped = (actions[4] as { selector: string; fallbackSelectors: string[] }).selector;
    expect(scoped).toContain(`.mat-mdc-select-panel ${option}`);
    expect(actions[4]).toMatchObject({ type: 'click', fallbackSelectors: [option] });
    // The save after a choice waits for the form to enable it, and is skipped if it never does.
    expect(actions[6]).toMatchObject({
      type: 'click',
      selector: 'button.save',
      skipIfDisabled: true,
      timeoutMs: 15_000,
    });
  });

  it('a click on a page that was still redirecting is left out', () => {
    const list = events(nav('/'), click('#splash'), nav('/sso'), click('#sign-in'));
    (list[1] as RecordedEvent).at = (list[0] as RecordedEvent).at + 200;
    (list[2] as RecordedEvent).at = (list[1] as RecordedEvent).at + 200;
    expect(types(actionsOf(list))).toEqual(['navigate', 'click']);
    expect(actionsOf(list)[1]).toMatchObject({ selector: '#sign-in' });
    // A person's click a second after the page loaded is kept, with its navigation.
    expect(types(actionsOf(events(nav('/'), click('#go'), nav('/next'))))).toEqual([
      'navigate',
      'click',
      'waitForNavigation',
    ]);
  });

  it('removed events and rapid double clicks are left out', () => {
    const list = events(nav('/'), click('#a'), click('#a'), click('#gone'));
    (list[2] as RecordedEvent).at = (list[1] as RecordedEvent).at + 100;
    (list[3] as RecordedEvent).removed = true;
    expect(types(actionsOf(list))).toEqual(['navigate', 'click']);
  });

  it('a click that saved something waits for that response', () => {
    const list = events(nav('/cart'), click('#buy'));
    const actions = actionsOf(list, [
      call({ url: 'https://tracker.example/collect', method: 'POST', startedAt: T0 + 1100 }),
      call({ url: `${SITE}/api/orders`, method: 'POST', status: 201, startedAt: T0 + 1300 }),
    ]);
    expect(actions[1]).toMatchObject({
      type: 'click',
      selector: '#buy',
      awaitResponse: 'POST /api/orders',
      timeoutMs: 30_000,
    });
  });
});

describe('proposals', () => {
  it('a long recording is cut to fit a step, and the review says so', () => {
    const pairs: Ev[] = [];
    for (let i = 0; i < 300; i++) pairs.push(click(`#next-${i}`), nav(`/page-${i}`));
    const list = events(nav('/form'), fill('#notes', 'x'.repeat(12_000)), ...pairs);
    const review = buildRecordingReview({
      recording: { startUrl: `${SITE}/form`, events: list },
      passwords: new Map(),
      network: [],
    });
    expect(RecordingReview.safeParse(review).success).toBe(true);
    const step = review.step as Extract<typeof review.step, { type: 'browser' }>;
    expect(step.browser.actions.length).toBeLessThanOrEqual(500);
    const notes = step.browser.actions.find((a) => a.type === 'fill');
    expect(notes && 'value' in notes ? notes.value?.length : 0).toBe(10_000);
    expect(review.warnings).toEqual([
      expect.stringMatching(/first 500 actions/),
      expect.stringMatching(/10,000 characters/),
    ]);
  });

  it('typed emails and passwords are proposed as variables', () => {
    const list = events(
      nav('/signup'),
      fill('#email', 'ada@example.com'),
      fill('#password', PASSWORD_MASK),
      fill('#confirm-password', PASSWORD_MASK),
      fill('#company', 'Acme Ltd'),
      fill('#notes', 'deliver after 5'),
      click('#create'),
    );
    const passwords = new Map([
      [2, PASSWORD],
      [3, PASSWORD],
    ]);
    const review = buildRecordingReview({
      recording: { startUrl: `${SITE}/signup`, events: list },
      passwords,
      network: [],
    });
    expect(RecordingReview.safeParse(review).success).toBe(true);
    const step = review.step as Extract<typeof review.step, { type: 'browser' }>;
    const fills = step.browser.actions.filter((a) => a.type === 'fill');
    // Password fields read the variable, never the dots or the value.
    expect(fills.map((a) => a.value)).toEqual([
      'ada@example.com',
      '{{password}}',
      '{{password}}',
      'Acme Ltd',
      'deliver after 5',
    ]);

    const byKind = Object.fromEntries(review.variables.map((v) => [v.kind, v]));
    expect(byKind.email).toMatchObject({
      name: 'email',
      value: 'ada@example.com',
      secret: false,
      detected: true,
    });
    expect(byKind.password).toMatchObject({ name: 'password', secret: true, value: null });
    expect(byKind.password?.actionIndexes).toHaveLength(2);
    expect(byKind.company).toMatchObject({ name: 'company', value: 'Acme Ltd' });
    // Every typed value is offered, even when no rule names it.
    expect(byKind.other).toMatchObject({ detected: false, value: 'deliver after 5' });
    expect(new Set(review.variables.map((v) => v.id)).size).toBe(review.variables.length);

    const text = JSON.stringify(review);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(PASSWORD_MASK);
    // Stable ids: the same recording gives the same proposals.
    const again = buildRecordingReview({
      recording: { startUrl: `${SITE}/signup`, events: list },
      passwords,
      network: [],
    });
    expect(again.variables.map((v) => v.id)).toEqual(review.variables.map((v) => v.id));
  });

  it('a different password gets its own variable', () => {
    const list = events(nav('/'), fill('#old', PASSWORD_MASK), fill('#new', PASSWORD_MASK));
    const vars = detectVariables(
      generateBrowserStep(list, SITE, {
        passwords: new Map([
          [1, 'old-one'],
          [2, 'new-one'],
        ]),
      }).browser.actions,
    );
    expect(vars.filter((v) => v.secret).map((v) => v.name)).toEqual(['password', 'password2']);
  });

  it('a token in a login response is proposed as an extract', () => {
    const found = detectExtracts([
      call({
        url: `${SITE}/api/login`,
        method: 'POST',
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: JSON.stringify({ data: { access_token: 'fixture-access-token-value' } }),
      }),
      call({
        url: `${SITE}/app.js`,
        resourceType: 'script',
        responseBody: '{"token":"x123456789"}',
      }),
      call({
        url: `${SITE}/api/me`,
        cookies: { sent: [], set: ['session_id', 'KEYCLOAK_SESSION'] },
      }),
    ]);
    expect(found.find((p) => p.kind === 'token')).toMatchObject({
      detected: true,
      extract: {
        variable: 'access_token',
        source: 'response',
        urlContains: '/api/login',
        jsonPath: '$.data.access_token',
        from: 'body',
      },
    });
    expect(found.filter((p) => p.kind === 'token')).toHaveLength(1);
    expect(found.find((p) => p.kind === 'cookie')).toMatchObject({
      extract: { variable: 'session_id', source: 'cookie', cookieName: 'session_id' },
    });
    expect(JSON.stringify(found)).not.toContain('KEYCLOAK');
  });

  it('analytics calls are never proposed as assertions', () => {
    const found = detectAssertions(
      [{ type: 'navigate', url: `${SITE}/`, waitUntil: 'load' }],
      [
        call({
          url: 'https://www.google-analytics.com/g/collect?v=2',
          method: 'POST',
          status: 204,
        }),
        call({ url: `${SITE}/events`, method: 'POST' }),
        call({ url: `${SITE}/wa/ping`, method: 'POST' }),
        call({ url: 'https://api.segment.io/v1/t', method: 'POST' }),
      ],
    );
    expect(found).toEqual([]);
  });

  it('a POST that succeeded is proposed as an API status check', () => {
    const list = events(nav('/cart'), click('#buy'), nav('/orders/thanks'));
    const network = [
      call({ url: `${SITE}/api/orders`, method: 'POST', status: 201, startedAt: T0 + 1300 }),
      call({ url: `${SITE}/api/orders/550e8400-e29b-41d4-a716-446655440000`, method: 'PATCH' }),
      call({ url: `${SITE}/api/broken`, method: 'POST', status: 500 }),
    ];
    const actions = actionsOf(list, network);
    const found = detectAssertions(actions, network);
    const api = found.filter((p) => p.kind === 'api-status');
    expect(api).toHaveLength(1);
    expect(api[0]).toMatchObject({
      detected: true,
      label: 'POST /api/orders answers 201',
      action: { type: 'waitForResponse', urlContains: '/api/orders', timeoutMs: 10_000 },
      // Right after the click that sends it, so the wait is armed before the click.
      insertAfterIndex: 1,
    });
    const url = found.find((p) => p.kind === 'url-check');
    expect(url).toMatchObject({ action: { type: 'evaluate' }, insertAfterIndex: 0 });
    expect(JSON.stringify(url)).toContain('/cart');
  });
});
