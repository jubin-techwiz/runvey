import { EMAIL_NEEDS_SMTP } from '@runvey/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { renderApp } from '@/test/render.tsx';
import { scheduleOf } from '@/test/schedule-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

const SLACK = {
  id: 'ch1',
  name: '#qa-alerts',
  type: 'webhook',
  format: 'slack',
  host: 'hooks.slack.com',
  recipients: [],
  enabled: true,
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
} as const;

const LEADS = {
  ...SLACK,
  id: 'ch2',
  name: 'QA leads',
  type: 'email',
  format: null,
  host: null,
  recipients: ['lead@example.com', 'b@example.com', 'c@example.com'],
} as const;

const usedBy = (ids: string[], n: number) =>
  Array.from({ length: n }, (_, i) =>
    scheduleOf({ id: `sc${i}`, notify: { channelIds: ids, on: 'state-change', afterFailures: 1 } }),
  );

function server(
  channels: unknown[] = [],
  extra: Record<string, FakeHandler> = {},
  { emailAvailable = true, schedules = [] as unknown[] } = {},
) {
  let list = [...channels];
  return installFakeApi({
    'GET /api/alert-channels': () => ({ body: { channels: list, emailAvailable } }),
    'GET /api/schedules': () => ({ body: { schedules } }),
    'POST /api/alert-channels': ({ body }) => {
      const b = body as { name: string; webhook: { url: string; format: string } };
      const made = {
        ...SLACK,
        id: 'ch9',
        name: b.name,
        format: b.webhook.format,
        host: new URL(b.webhook.url).host,
      };
      list = [...list, made];
      return { status: 201, body: made };
    },
    ...extra,
  });
}

const openAlerts = async () => {
  await renderApp('/automation?tab=alerts');
  return within(main()).findByRole('tabpanel', { name: 'Alerts' });
};

describe('alert channels', () => {
  it('lists each channel by type and where it sends, never the full address', async () => {
    server([SLACK, LEADS], {}, { schedules: usedBy(['ch1'], 3) });
    const panel = await openAlerts();
    const slack = (await within(panel).findByText('#qa-alerts')).closest('tr') as HTMLElement;
    expect(within(slack).getByText('Slack')).toBeInTheDocument();
    expect(within(slack).getByText('hooks.slack.com')).toBeInTheDocument();
    expect(within(slack).getByText('3 schedules')).toBeInTheDocument();
    const leads = within(panel).getByText('QA leads').closest('tr') as HTMLElement;
    expect(within(leads).getByText('3 people')).toBeInTheDocument();
    expect(within(leads).getByText('Not used')).toBeInTheDocument();
  });

  it('adds a Slack channel with a hidden URL, then shows only its host', async () => {
    const api = server();
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Add channel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a channel' });
    await u.click(within(dialog).getByRole('radio', { name: 'Slack' }));
    await u.type(within(dialog).getByRole('textbox', { name: 'Name' }), '#qa-alerts');
    const url = within(dialog).getByLabelText('Webhook URL');
    expect(url).toHaveAttribute('type', 'password');
    const secret = ['https://hooks.slack.com/services', 'T0', 'B0', 'x'.repeat(24)].join('/');
    await u.type(url, secret);
    await u.click(within(dialog).getByRole('button', { name: 'Save channel' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
        type: 'webhook',
        name: '#qa-alerts',
        webhook: { url: secret, format: 'slack' },
      }),
    );
    expect(await within(panel).findByText('hooks.slack.com')).toBeInTheDocument();
    expect(screen.queryByText(secret)).toBeNull();
  });

  it('editing shows the URL as saved and hidden, and an empty field keeps it', async () => {
    const api = server([SLACK], {
      'PATCH /api/alert-channels/ch1': ({ body }) => ({ body: { ...SLACK, ...(body as object) } }),
    });
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Edit #qa-alerts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit #qa-alerts' });
    const url = within(dialog).getByLabelText('Webhook URL');
    expect(url).toHaveValue('');
    expect(url).toHaveAttribute('placeholder', 'Saved, hidden');
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await u.clear(name);
    await u.type(name, '#qa');
    await u.click(within(dialog).getByRole('button', { name: 'Save channel' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        name: '#qa',
        webhook: { format: 'slack' },
      }),
    );
  });

  it('Send test shows a sent message as a status', async () => {
    server([SLACK], { 'POST /api/alert-channels/ch1/test': () => ({ body: { ok: true } }) });
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Edit #qa-alerts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit #qa-alerts' });
    await u.click(within(dialog).getByRole('button', { name: 'Send test' }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Test message sent.');
  });

  it('Send test shows a failed delivery as an alert with the reason', async () => {
    server([SLACK], {
      'POST /api/alert-channels/ch1/test': () => ({
        body: { ok: false, error: 'Slack answered 404: no_service.' },
      }),
    });
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Edit #qa-alerts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit #qa-alerts' });
    await u.click(within(dialog).getByRole('button', { name: 'Send test' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Slack answered 404: no_service.',
    );
  });

  it('without an SMTP server, Email is offered disabled with the reason', async () => {
    server([], {}, { emailAvailable: false });
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Add channel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a channel' });
    const email = within(dialog).getByRole('radio', { name: 'Email' });
    expect(email).toBeDisabled();
    expect(email).toHaveAccessibleDescription(EMAIL_NEEDS_SMTP);
  });

  it('deleting a channel schedules use asks first and says how many', async () => {
    const api = server(
      [SLACK],
      { 'DELETE /api/alert-channels/ch1': () => ({ body: { ok: true } }) },
      {
        schedules: usedBy(['ch1'], 3),
      },
    );
    const panel = await openAlerts();
    const u = userEvent.setup();
    await u.click(await within(panel).findByRole('button', { name: 'Edit #qa-alerts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit #qa-alerts' });
    await u.click(within(dialog).getByRole('button', { name: 'Delete channel' }));
    expect(
      within(dialog).getByText(
        '3 schedules send to #qa-alerts. Deleting it stops their alerts here.',
      ),
    ).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('a viewer sees channels but cannot add, edit or switch them', async () => {
    server([SLACK], {
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    const panel = await openAlerts();
    await within(panel).findByText('#qa-alerts');
    expect(within(panel).queryByRole('button', { name: 'Add channel' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: /^Edit/ })).toBeNull();
    expect(within(panel).queryByRole('switch')).toBeNull();
  });
});
