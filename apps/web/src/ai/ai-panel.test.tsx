import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, SIGNED_IN_USER } from '@/test/fake-api.ts';
import { preferTeamWorkspace, TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};
const sse = (events: [string, unknown][]) =>
  events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');

function aiServer(extra: Record<string, FakeHandler> = {}, instanceRole = 'owner') {
  preferTeamWorkspace();
  return installFakeApi({
    'GET /api/auth/state': () => ({
      body: { state: 'signed-in', user: { ...SIGNED_IN_USER, instanceRole } },
    }),
    'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
    'GET /api/ai/status': () => ({ body: OK_STATUS }),
    'GET /api/ai/conversations': () => ({ body: { conversations: [] } }),
    'GET /api/runs/r48': () => ({ body: runDetail() }),
    ...extra,
  });
}

async function openPanel() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'AI assistant' }));
  return { user, panel: await screen.findByRole('dialog', { name: 'AI assistant' }) };
}

const chatCall = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.find((c) => c.method === 'POST' && c.path === '/api/ai/chat');

describe('the ✦ panel', () => {
  it('the chip names the current run and can be turned off', async () => {
    const { calls } = aiServer({
      'POST /api/ai/chat': () => ({
        raw: sse([
          ['delta', { text: 'Fine.' }],
          [
            'done',
            { conversationId: 'c1', messageId: 'm2', usage: { inputTokens: 5, outputTokens: 1 } },
          ],
        ]),
      }),
    });
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { user, panel } = await openPanel();
    expect(within(panel).getByText('About: Run #48 · Checkout flow')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /Explain this failure/ })).toBeInTheDocument();
    await user.click(within(panel).getByRole('checkbox', { name: "Don't use this page" }));
    await user.type(within(panel).getByLabelText('Ask the AI'), 'Hello{Enter}');
    await waitFor(() => expect(within(panel).getByTestId('ai-live')).toHaveTextContent('Fine.'));
    expect(chatCall(calls)?.body).toEqual({ message: 'Hello', subject: null });
  });

  it('chat streams a reply', async () => {
    const { calls } = aiServer({
      'POST /api/ai/chat': () => ({
        raw: sse([
          ['delta', { text: 'The **Pay** step ' }],
          ['delta', { text: 'got a 402.' }],
          [
            'done',
            {
              conversationId: 'c1',
              messageId: 'm2',
              usage: { inputTokens: 1920, outputTokens: 140 },
            },
          ],
        ]),
      }),
    });
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { user, panel } = await openPanel();
    await user.type(within(panel).getByLabelText('Ask the AI'), 'Why did it fail?{Enter}');
    expect(await within(panel).findByText('Why did it fail?')).toBeInTheDocument();
    await waitFor(() => expect(within(panel).getByText('Pay').tagName).toBe('STRONG'));
    expect(
      within(panel).getByText('Claude · claude-opus-5-5 · 1,920 tokens in · 140 out'),
    ).toBeInTheDocument();
    // The finished reply is announced once, in the polite live region.
    const live = within(panel).getByTestId('ai-live');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('The **Pay** step got a 402.');
    expect(chatCall(calls)?.body).toEqual({
      message: 'Why did it fail?',
      subject: { kind: 'run', id: 'r48' },
    });
    // The next message continues the same conversation.
    await user.type(within(panel).getByLabelText('Ask the AI'), 'And now?{Enter}');
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/ai/chat').at(-1)?.body).toMatchObject({
        conversationId: 'c1',
      }),
    );
  });

  it('a broken stream keeps the partial reply', async () => {
    aiServer({
      'POST /api/ai/chat': () => ({
        raw: sse([
          ['delta', { text: 'The Add to cart step got ' }],
          [
            'error',
            { code: 'ai_provider_error', message: 'The AI provider returned an error: 529.' },
          ],
        ]),
      }),
    });
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { user, panel } = await openPanel();
    await user.type(within(panel).getByLabelText('Ask the AI'), 'Why?{Enter}');
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent('The AI provider returned an error: 529.');
    expect(within(panel).getByText('The Add to cart step got')).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('not configured explains and links admins to Settings → AI', async () => {
    aiServer({
      'GET /api/ai/status': () => ({ body: { available: false, reason: 'not_configured' } }),
    });
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { panel } = await openPanel();
    expect(
      await within(panel).findByText(
        "AI isn't set up. An instance admin can add a provider in Settings → AI.",
      ),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Go to Settings → AI' })).toHaveAttribute(
      'href',
      '/settings/ai',
    );
    expect(within(panel).queryByLabelText('Ask the AI')).not.toBeInTheDocument();
  });

  it('not configured shows no Settings link to a member', async () => {
    aiServer(
      { 'GET /api/ai/status': () => ({ body: { available: false, reason: 'not_configured' } }) },
      'member',
    );
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { panel } = await openPanel();
    await within(panel).findByText(
      "AI isn't set up. An instance admin can add a provider in Settings → AI.",
    );
    expect(within(panel).queryByRole('link', { name: 'Go to Settings → AI' })).toBeNull();
  });

  it('history lists and deletes a conversation', async () => {
    let conversations = [
      { id: 'c1', title: 'Why does Add to cart fail?', updatedAt: '2027-01-02T10:00:00.000Z' },
      { id: 'c2', title: 'Which assertions?', updatedAt: '2027-01-01T10:00:00.000Z' },
    ];
    const { calls } = aiServer({
      'GET /api/ai/conversations': () => ({ body: { conversations } }),
      'DELETE /api/ai/conversations/c1': () => {
        conversations = conversations.filter((c) => c.id !== 'c1');
        return { body: { ok: true } };
      },
      'GET /api/ai/conversations/c2': () => ({
        body: {
          ...conversations[0],
          messages: [
            {
              id: 'm1',
              role: 'user',
              content: 'Which assertions?',
              partial: false,
              createdAt: '2027-01-01T10:00:00.000Z',
            },
            {
              id: 'm2',
              role: 'assistant',
              content: 'Check the *total*.',
              partial: false,
              createdAt: '2027-01-01T10:00:01.000Z',
            },
          ],
        },
      }),
    });
    await renderApp('/runs/r48');
    await screen.findByRole('heading', { name: /Checkout flow #48/ });
    const { user, panel } = await openPanel();
    await user.click(within(panel).getByRole('button', { name: 'History' }));
    const list = await within(panel).findByRole('list', { name: 'Your conversations in QA team' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(panel).getByText('Only you can see these.')).toBeInTheDocument();
    await user.click(
      within(list).getByRole('button', { name: 'Delete: Why does Add to cart fail?' }),
    );
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/ai/conversations/c1')).toBe(
      true,
    );
    await user.click(within(list).getByRole('button', { name: /^Which assertions\?/ }));
    expect(await within(panel).findByText('total')).toBeInTheDocument();
    expect(within(panel).getByLabelText('Ask the AI')).toBeInTheDocument();
  });
});
