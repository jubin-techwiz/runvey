import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeCall, type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { preferTeamWorkspace, TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};
const INSTALL = {
  id: 'install',
  title: 'Install Runvey',
  summary: 'Run Runvey with Docker.',
  collection: 'getting-started',
  type: 'tutorial',
};
const sse = (events: [string, unknown][]) =>
  events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const ANSWER = sse([
  ['delta', { text: 'Open **Automation** and choose **New schedule** [1].' }],
  [
    'done',
    {
      citations: [
        {
          n: 1,
          articleId: 'schedules',
          anchor: 'create-a-schedule',
          title: 'Schedule a test or suite — Create a schedule',
        },
      ],
      notCovered: false,
      closest: [],
    },
  ],
]);

function server(extra: Record<string, FakeHandler> = {}) {
  preferTeamWorkspace();
  return installFakeApi({
    'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
    'GET /api/ai/status': () => ({ body: OK_STATUS }),
    'GET /api/ai/conversations': () => ({ body: { conversations: [] } }),
    'POST /api/ai/help/ask': () => ({ raw: ANSWER }),
    ...extra,
  });
}
const askCalls = (calls: FakeCall[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === '/api/ai/help/ask');

async function openHelpMode() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'AI assistant' }));
  const panel = await screen.findByRole('dialog', { name: 'AI assistant' });
  await user.click(
    within(within(panel).getByRole('group', { name: 'Mode' })).getByRole('button', {
      name: 'Help',
    }),
  );
  return { user, panel };
}

describe('Help mode', () => {
  it('the switch shows Assistant and Help', async () => {
    server();
    await renderApp('/');
    await userEvent.click(screen.getByRole('button', { name: 'AI assistant' }));
    const panel = await screen.findByRole('dialog', { name: 'AI assistant' });
    const mode = within(panel).getByRole('group', { name: 'Mode' });
    expect(within(mode).getByRole('button', { name: 'Assistant' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(mode).getByRole('button', { name: 'Help' }));
    expect(within(mode).getByRole('button', { name: 'Help' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      await within(panel).findByText(
        "Answers come only from Runvey's help articles. Nothing is saved.",
      ),
    ).toBeInTheDocument();
  });

  it('Ask streams an answer with citation links', async () => {
    const { calls } = server();
    await renderApp('/automation');
    const { user, panel } = await openHelpMode();
    await user.type(
      await within(panel).findByLabelText('Ask about Runvey'),
      'How do I schedule?{Enter}',
    );
    const cite = await within(panel).findByRole('link', {
      name: 'Source 1: Schedule a test or suite — Create a schedule',
    });
    expect(cite).toHaveAttribute('href', '/help/schedules#create-a-schedule');
    expect(cite).toHaveTextContent('[1]');
    const sources = within(panel).getByRole('region', { name: 'Sources' });
    expect(within(sources).getByRole('link', { name: /Schedule a test or suite/ })).toHaveAttribute(
      'href',
      '/help/schedules#create-a-schedule',
    );
    expect(askCalls(calls)[0]?.body).toEqual({
      question: 'How do I schedule?',
      screen: '/automation',
      history: [],
    });
    // The next question carries the last exchange.
    await user.type(await within(panel).findByLabelText('Ask about Runvey'), 'And then?{Enter}');
    await waitFor(() => expect(askCalls(calls)).toHaveLength(2));
    expect(askCalls(calls)[1]?.body).toMatchObject({
      question: 'And then?',
      history: [
        {
          question: 'How do I schedule?',
          answer: 'Open **Automation** and choose **New schedule** [1].',
        },
      ],
    });
  });

  it('not covered lists the closest articles', async () => {
    server({
      'POST /api/ai/help/ask': () => ({
        raw: sse([['done', { citations: [], notCovered: true, closest: [INSTALL] }]]),
      }),
    });
    await renderApp('/');
    const { user, panel } = await openHelpMode();
    await user.type(await within(panel).findByLabelText('Ask about Runvey'), 'Kubernetes?{Enter}');
    expect(
      await within(panel).findByText("The help articles don't cover this yet."),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /Install Runvey/ })).toHaveAttribute(
      'href',
      '/help/install',
    );
  });

  it('AI unavailable still offers search', async () => {
    server({
      'GET /api/ai/status': () => ({ body: { available: false, reason: 'not_configured' } }),
    });
    await renderApp('/');
    const { user, panel } = await openHelpMode();
    await user.type(await within(panel).findByRole('searchbox', { name: 'Search help' }), 'cron');
    await user.click(within(panel).getByRole('button', { name: 'Search' }));
    const sheet = await screen.findByRole('dialog', { name: 'Help' });
    expect(within(sheet).getByRole('searchbox', { name: 'Search help' })).toHaveValue('cron');
  });

  it('New question clears the conversation', async () => {
    server();
    await renderApp('/');
    const { user, panel } = await openHelpMode();
    await user.type(
      await within(panel).findByLabelText('Ask about Runvey'),
      'How do I schedule?{Enter}',
    );
    await within(panel).findByRole('link', { name: /Source 1/ });
    await user.click(within(panel).getByRole('button', { name: 'New question' }));
    expect(within(panel).queryByText('How do I schedule?')).toBeNull();
    expect(within(panel).queryByRole('link', { name: /Source 1/ })).toBeNull();
  });

  it('New question while an answer streams stops it, and the next question is asked', async () => {
    let first = true;
    const { calls } = server({
      'POST /api/ai/help/ask': () => {
        if (!first) return { raw: ANSWER };
        first = false;
        return new Promise(() => {});
      },
    });
    await renderApp('/');
    const { user, panel } = await openHelpMode();
    await user.type(
      await within(panel).findByLabelText('Ask about Runvey'),
      'How do I schedule?{Enter}',
    );
    await within(panel).findByRole('button', { name: /Stop/ });
    await user.click(within(panel).getByRole('button', { name: 'New question' }));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: /Stop/ })).toBeNull());
    await user.type(within(panel).getByLabelText('Ask about Runvey'), 'And alerts?{Enter}');
    await waitFor(() => expect(askCalls(calls)).toHaveLength(2));
    expect(askCalls(calls)[1]?.body).toMatchObject({ question: 'And alerts?', history: [] });
    await within(panel).findByRole('link', { name: /Source 1/ });
  });

  it('a source link closes the panel so the article can be read, and the answer stays', async () => {
    server();
    await renderApp('/automation');
    const { user, panel } = await openHelpMode();
    await user.type(
      await within(panel).findByLabelText('Ask about Runvey'),
      'How do I schedule?{Enter}',
    );
    await user.click(await within(panel).findByRole('link', { name: /Source 1/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'AI assistant' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'AI assistant' }));
    const again = await screen.findByRole('dialog', { name: 'AI assistant' });
    expect(within(again).getByText('How do I schedule?')).toBeInTheDocument();
  });

  it('Ask AI in the Help sheet opens Help mode with the typed question', async () => {
    const { calls } = server();
    await renderApp('/');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Help' }));
    const sheet = await screen.findByRole('dialog', { name: 'Help' });
    await user.type(within(sheet).getByRole('searchbox', { name: 'Search help' }), 'kubernetes');
    await user.click(await within(sheet).findByRole('button', { name: /Ask AI about this/ }));
    const panel = await screen.findByRole('dialog', { name: 'AI assistant' });
    expect(within(panel).getByRole('button', { name: 'Help' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() => expect(askCalls(calls)[0]?.body).toMatchObject({ question: 'kubernetes' }));
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
  });
});
