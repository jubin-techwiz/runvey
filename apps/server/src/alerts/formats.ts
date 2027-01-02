// What an alert says, independent of where it goes, and its shape for each destination: Slack, a
// Teams Adaptive Card, Runvey's own JSON, and email. Every text that came from a user or from the
// API under test is escaped for the destination, so a failure message can't become a link or markup.

export type AlertKind = 'failed' | 'recovered' | 'test';

export type AlertMessage = {
  kind: AlertKind;
  // Null on a test message.
  scheduleId: string | null;
  runId: string | null;
  scheduleName: string;
  targetName: string;
  environmentName: string | null;
  result: { passed: number; total: number };
  durationMs: number | null;
  // When it happened (ISO), shown in the schedule's time zone.
  at: string;
  timezone: string;
  // The first failure, in one line.
  failure: string | null;
  // Failed runs in a row: the current streak on a failure, the one that ended on a recovery.
  streak: number;
  // Null without RUNVEY_PUBLIC_URL.
  links: { run: string; schedule: string } | null;
  // On a test message: the channel being tried.
  channelName?: string;
};

type Fact = [label: string, value: string];
type Link = { label: string; url: string };

const COLOR = { failed: '#d92d20', recovered: '#2da44e', test: '#6e7681' } as const;

export const oneLine = (s: string, max = 300): string =>
  s.replace(/\s+/g, ' ').trim().slice(0, max);

function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

function formatWhen(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function testMessage(channelName: string, at: Date): AlertMessage {
  return {
    kind: 'test',
    scheduleId: null,
    runId: null,
    scheduleName: '',
    targetName: '',
    environmentName: null,
    result: { passed: 0, total: 0 },
    durationMs: null,
    at: at.toISOString(),
    timezone: 'UTC',
    failure: null,
    streak: 0,
    links: null,
    channelName,
  };
}

function title(m: AlertMessage): string {
  const name = oneLine(m.scheduleName, 200);
  if (m.kind === 'test') return 'Runvey test message';
  if (m.kind === 'recovered') return `${name} recovered`;
  return `${name} failed${m.streak > 1 ? ` (${m.streak} in a row)` : ''}`;
}

function summary(m: AlertMessage): string {
  if (m.kind === 'test') {
    return `If you can read this, the channel “${oneLine(m.channelName ?? '', 80)}” works. Alerts for failing schedules will arrive here.`;
  }
  if (m.kind === 'recovered') {
    return m.streak > 1
      ? `Passing again after ${m.streak} failed runs.`
      : 'Passing again after a failed run.';
  }
  const { passed, total } = m.result;
  return total > 0
    ? `${total - passed} of ${total} failed.`
    : oneLine(m.failure ?? 'The run could not be completed.');
}

function facts(m: AlertMessage): Fact[] {
  const when = formatWhen(m.at, m.timezone);
  if (m.kind === 'test') return [['Sent', when]];
  return [
    ['Test', m.targetName],
    ...(m.environmentName ? ([['Environment', m.environmentName]] as Fact[]) : []),
    ['Result', `${m.result.passed}/${m.result.total} passed`],
    ['Duration', formatDuration(m.durationMs)],
    ['When', when],
  ];
}

function links(m: AlertMessage): Link[] {
  if (!m.links) return [];
  return [
    { label: 'Open the run', url: m.links.run },
    { label: 'Open the schedule', url: m.links.schedule },
  ];
}

const detail = (m: AlertMessage): string | null =>
  m.kind === 'failed' && m.failure ? oneLine(m.failure) : null;

// ── Slack ──

const slackEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toSlack(m: AlertMessage): Record<string, unknown> {
  const failure = detail(m);
  const text = [
    slackEscape(summary(m)),
    failure ? `\`${slackEscape(failure).replace(/`/g, "'")}\`` : '',
    ...links(m).map((l) => `<${l.url}|${slackEscape(l.label)}>`),
  ]
    .filter(Boolean)
    .join('\n');
  return {
    text: slackEscape(title(m)),
    attachments: [
      {
        color: COLOR[m.kind],
        title: slackEscape(title(m)),
        text,
        fields: facts(m).map(([label, value]) => ({
          title: slackEscape(label),
          value: slackEscape(value),
          short: true,
        })),
        footer: 'Runvey',
        ts: Math.floor(Date.parse(m.at) / 1000),
      },
    ],
  };
}

// ── Teams ──

// Teams renders card text as markdown: `[Reset your password](https://evil)` in an error body would
// arrive as a link. Backslash-escaping the markdown characters shows it literally.
export const teamsEscape = (s: string): string => s.replace(/([\\`*_[\]()~<>#])/g, '\\$1');

// An Adaptive Card in the envelope Teams "Workflows" webhooks expect.
export function toTeams(m: AlertMessage): Record<string, unknown> {
  const failure = detail(m);
  const color = m.kind === 'failed' ? 'Attention' : m.kind === 'recovered' ? 'Good' : 'Default';
  const actions = links(m).map((l) => ({ type: 'Action.OpenUrl', title: l.label, url: l.url }));
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text: teamsEscape(title(m)),
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
              color,
            },
            { type: 'TextBlock', text: teamsEscape(summary(m)), wrap: true, spacing: 'Small' },
            ...(failure
              ? [
                  {
                    type: 'TextBlock',
                    text: teamsEscape(failure),
                    wrap: true,
                    fontType: 'Monospace',
                    isSubtle: true,
                    spacing: 'Small',
                  },
                ]
              : []),
            {
              type: 'FactSet',
              facts: facts(m).map(([label, value]) => ({
                title: teamsEscape(label),
                value: teamsEscape(value),
              })),
            },
          ],
          ...(actions.length ? { actions } : {}),
        },
      },
    ],
  };
}

// ── Runvey's own JSON ──

export function toGeneric(m: AlertMessage): Record<string, unknown> {
  const failure = detail(m);
  return {
    event: m.kind === 'test' ? 'test' : `schedule.${m.kind}`,
    title: title(m),
    summary: summary(m),
    ...(failure ? { failure } : {}),
    facts: Object.fromEntries(facts(m)),
    ...(m.scheduleId ? { schedule: { id: m.scheduleId, name: m.scheduleName } } : {}),
    ...(m.runId
      ? {
          run: {
            id: m.runId,
            passed: m.result.passed,
            total: m.result.total,
            durationMs: m.durationMs,
          },
        }
      : {}),
    links: links(m),
    sentAt: m.at,
  };
}

// ── Email ──

const htmlEscape = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function toEmail(m: AlertMessage): { subject: string; text: string; html: string } {
  // One line: a name with a line break must never become a second header.
  const subject = `[Runvey] ${oneLine(title(m), 180)}`;
  const failure = detail(m);
  const rows = facts(m);
  const urls = links(m);
  const text = [
    title(m),
    '',
    summary(m),
    ...(failure ? ['', failure] : []),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(urls.length ? ['', ...urls.map((l) => `${l.label}: ${l.url}`)] : []),
  ].join('\n');
  const html = [
    '<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px">',
    `<h2 style="margin:0 0 8px;color:${COLOR[m.kind]}">${htmlEscape(title(m))}</h2>`,
    `<p style="margin:0 0 12px">${htmlEscape(summary(m))}</p>`,
    failure
      ? `<pre style="background:#f6f8fa;padding:8px;border-radius:6px;white-space:pre-wrap">${htmlEscape(failure)}</pre>`
      : '',
    '<table style="border-collapse:collapse">',
    ...rows.map(
      ([k, v]) =>
        `<tr><td style="padding:2px 12px 2px 0;color:#59636e">${htmlEscape(k)}</td><td>${htmlEscape(v)}</td></tr>`,
    ),
    '</table>',
    urls.length
      ? `<p>${urls.map((l) => `<a href="${htmlEscape(l.url)}">${htmlEscape(l.label)}</a>`).join(' · ')}</p>`
      : '',
    '</div>',
  ].join('');
  return { subject, text, html };
}
