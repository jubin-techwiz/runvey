import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, SIGNED_IN_USER } from '@/test/fake-api.ts';
import { preferTeamWorkspace, TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const NOTICE =
  'Prompts are sent to the provider you choose. Runvey removes secrets first, but request and response content from your tests is included.';

const CLAUDE = {
  id: 'p1',
  preset: 'anthropic',
  label: 'Claude',
  baseUrl: 'https://api.anthropic.com',
  hasKey: true,
  model: 'claude-opus-5-5',
  enabled: true,
  isDefault: true,
  createdAt: '2027-01-02T00:00:00.000Z',
  updatedAt: '2027-01-02T00:00:00.000Z',
} as const;

const USAGE = {
  month: '2027-01',
  byFeature: [
    { feature: 'explain-failure', calls: 14, inputTokens: 61240, outputTokens: 8410 },
    { feature: 'chat', calls: 22, inputTokens: 48900, outputTokens: 11730 },
  ],
  total: { calls: 36, inputTokens: 110140, outputTokens: 20140 },
  cap: 2_000_000,
};

const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};

// A team workspace (you own it) with AI handlers; providers follow creates and edits.
function aiServer(
  opts: { providers?: object[]; instanceRole?: string; extra?: Record<string, FakeHandler> } = {},
) {
  preferTeamWorkspace();
  let providers: object[] = opts.providers ?? [CLAUDE];
  let enabled = true;
  return installFakeApi({
    'GET /api/auth/state': () => ({
      body: {
        state: 'signed-in',
        user: { ...SIGNED_IN_USER, instanceRole: opts.instanceRole ?? 'owner' },
      },
    }),
    'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
    'GET /api/instance/ai/providers': () => ({ body: { providers } }),
    'POST /api/instance/ai/providers': ({ body }) => {
      const b = body as Record<string, unknown>;
      const created = {
        ...CLAUDE,
        id: 'p2',
        preset: b.preset,
        label: b.label,
        baseUrl: b.baseUrl ?? '',
        hasKey: typeof b.apiKey === 'string',
        model: b.model,
        isDefault: false,
      };
      providers = [...providers, created];
      return { status: 201, body: created };
    },
    'GET /api/ai/status': () => ({
      body: providers.length
        ? enabled
          ? OK_STATUS
          : { ...OK_STATUS, available: false, reason: 'disabled' }
        : { available: false, reason: 'not_configured' },
    }),
    'GET /api/ai/settings': () => ({ body: { enabled, monthlyTokenCap: 2_000_000 } }),
    'PATCH /api/ai/settings': ({ body }) => {
      enabled = (body as { enabled: boolean }).enabled;
      return { body: { enabled, monthlyTokenCap: 2_000_000 } };
    },
    'GET /api/ai/usage': () => ({ body: USAGE }),
    ...opts.extra,
  });
}

describe('settings → AI', () => {
  it('shows the data notice and an AI entry in the settings nav', async () => {
    aiServer();
    await renderApp('/settings/ai');
    expect(await within(main()).findByText(NOTICE)).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(nav).getByRole('link', { name: 'AI' })).toHaveAttribute('aria-current', 'page');
  });

  it('the data notice links to what is sent', async () => {
    aiServer();
    await renderApp('/settings/ai');
    expect(
      await within(main()).findByRole('link', { name: 'Learn more about what AI is sent' }),
    ).toHaveAttribute('href', '/help/ai-features#what-is-sent');
  });

  it('an instance admin adds an Ollama provider without a key', async () => {
    const { calls } = aiServer({ providers: [] });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    expect(await within(main()).findByText('No AI provider yet')).toBeInTheDocument();
    await user.click(within(main()).getByRole('button', { name: 'Add provider' }));
    const form = within(main()).getByRole('form', { name: 'Add provider' });
    await user.selectOptions(within(form).getByLabelText('Provider'), 'ollama');
    expect(within(form).getByLabelText('Base URL')).toHaveValue('http://localhost:11434/v1');
    expect(
      within(form).getByText('In Docker, use http://host.docker.internal:11434/v1'),
    ).toBeInTheDocument();
    // Ollama cuts long prompts to its context setting.
    expect(within(form).getByText(/OLLAMA_CONTEXT_LENGTH/)).toHaveTextContent(
      'Ollama cuts prompts longer than its context length. Set OLLAMA_CONTEXT_LENGTH to 16384 or more on the Ollama server for AI actions.',
    );
    await user.clear(within(form).getByLabelText('Name'));
    await user.type(within(form).getByLabelText('Name'), 'Local Ollama');
    await user.type(within(form).getByLabelText('Model'), 'qwen3:14b');
    await user.click(within(form).getByRole('button', { name: 'Save provider' }));
    const table = await within(main()).findByRole('table', { name: 'Providers' });
    expect(within(table).getByText('Local Ollama')).toBeInTheDocument();
    expect(within(table).getByText('None needed')).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/instance/ai/providers');
    expect(post?.body).toEqual({
      preset: 'ollama',
      label: 'Local Ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen3:14b',
    });
  });

  it('before saving, load the models with their details and test the connection', async () => {
    const key = [['sk', 'or'].join('-'), 'v1', 'z'.repeat(30)].join('-');
    const { calls } = aiServer({
      providers: [],
      extra: {
        'POST /api/instance/ai/probe/models': () => ({
          body: {
            models: [
              {
                id: 'anthropic/claude-opus-4.8',
                name: 'Claude Opus 4.8',
                contextWindow: 1_000_000,
                maxOutput: 128_000,
                price: { inputPerMTok: 5, outputPerMTok: 25 },
                inputs: ['text', 'image'],
                details: null,
                kind: 'chat',
                structuredOutput: true,
              },
              {
                id: 'meta-llama/llama-4:free',
                name: 'Llama 4 (free)',
                contextWindow: 128_000,
                maxOutput: null,
                price: 'free',
                inputs: ['text'],
                details: null,
                kind: 'chat',
                structuredOutput: false,
              },
              {
                id: 'openai/text-embedding-3-small',
                name: 'Text Embedding 3 Small',
                contextWindow: 8192,
                maxOutput: null,
                price: { inputPerMTok: 0.02, outputPerMTok: 0 },
                inputs: ['text'],
                details: null,
                kind: 'embedding',
                structuredOutput: null,
              },
            ],
          },
        }),
        'POST /api/instance/ai/probe/message': () => ({
          body: { reply: 'OK', inputTokens: 12, outputTokens: 2, durationMs: 840 },
        }),
      },
    });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    await user.click(await within(main()).findByRole('button', { name: 'Add provider' }));
    const form = within(main()).getByRole('form', { name: 'Add provider' });
    await user.selectOptions(within(form).getByLabelText('Provider'), 'openrouter');
    await user.type(within(form).getByLabelText('API key'), key);
    await user.click(within(form).getByRole('button', { name: 'Load models' }));
    const picker = await within(form).findByRole('group', { name: 'Models from OpenRouter' });
    // Only models that can chat are offered.
    expect(within(picker).getAllByRole('radio')).toHaveLength(2);
    expect(within(picker).getByText("1 model that can't chat is hidden.")).toBeInTheDocument();
    expect(
      within(picker).getByText(
        '1M context · 128K out · Text, image · Structured output · $5 in · $25 out per 1M tokens',
      ),
    ).toBeInTheDocument();
    expect(
      within(picker).getByText('128K context · Text · No structured output · Free'),
    ).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Filter models'), 'llama');
    expect(within(picker).getAllByRole('radio')).toHaveLength(1);
    await user.click(within(picker).getByRole('radio', { name: /Llama 4/ }));
    expect(within(form).getByLabelText('Model')).toHaveValue('meta-llama/llama-4:free');
    expect(
      within(form).getByText(
        'Sends one short message. A paid provider bills the few tokens it uses.',
      ),
    ).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Test connection' }));
    expect(await within(form).findByRole('status')).toHaveTextContent(
      'Connected. meta-llama/llama-4:free answered in 0.8 s · 12 tokens in · 2 out.',
    );
    const probe = { preset: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: key };
    expect(calls.find((c) => c.path === '/api/instance/ai/probe/models')?.body).toEqual(probe);
    expect(calls.find((c) => c.path === '/api/instance/ai/probe/message')?.body).toEqual({
      ...probe,
      model: 'meta-llama/llama-4:free',
    });
  });

  it('the Anthropic preset requires a key', async () => {
    const { calls } = aiServer({ providers: [] });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    await user.click(await within(main()).findByRole('button', { name: 'Add provider' }));
    const form = within(main()).getByRole('form', { name: 'Add provider' });
    await user.selectOptions(within(form).getByLabelText('Provider'), 'anthropic');
    expect(within(form).getByLabelText('Model')).toHaveValue('claude-opus-5-5');
    await user.click(within(form).getByRole('button', { name: 'Save provider' }));
    expect(await within(form).findByText('Enter the API key.')).toBeInTheDocument();
    expect(within(form).getByLabelText('API key')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a saved key shows Saved, never the value', async () => {
    aiServer();
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    const table = await within(main()).findByRole('table', { name: 'Providers' });
    const row = within(table).getByRole('row', { name: /Claude/ });
    expect(within(row).getByText('Saved')).toBeInTheDocument();
    expect(within(row).getByText('Default')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Edit Claude' }));
    const form = within(main()).getByRole('form', { name: 'Edit Claude' });
    const key = within(form).getByLabelText('API key');
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toHaveValue('');
    expect(key).toHaveAttribute('placeholder', 'Saved');
  });

  it('send a test message shows reply, tokens and latency', async () => {
    const { calls } = aiServer({
      extra: {
        'POST /api/instance/ai/providers/p1/test': () => ({
          body: {
            reply: 'I can hear you clearly.',
            inputTokens: 24,
            outputTokens: 9,
            durationMs: 1800,
          },
        }),
      },
    });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    const bench = await within(main()).findByRole('region', { name: 'Send a test message' });
    expect(within(bench).getByLabelText('To')).toHaveDisplayValue('Claude · claude-opus-5-5');
    await user.click(within(bench).getByRole('button', { name: 'Send' }));
    const result = await within(bench).findByRole('status');
    expect(within(result).getByText('I can hear you clearly.')).toBeInTheDocument();
    expect(within(result).getByText('24 tokens in · 9 out · 1.8 s')).toBeInTheDocument();
    const post = calls.find((c) => c.path === '/api/instance/ai/providers/p1/test');
    expect(post?.body).toEqual({ prompt: 'Reply with one short sentence saying you can hear me.' });
  });

  it('a non-admin sees no instance section', async () => {
    aiServer({ instanceRole: 'member' });
    await renderApp('/settings/ai');
    expect(await within(main()).findByText('Use AI in this workspace')).toBeInTheDocument();
    expect(within(main()).queryByRole('table', { name: 'Providers' })).not.toBeInTheDocument();
    expect(within(main()).queryByRole('button', { name: 'Add provider' })).not.toBeInTheDocument();
    expect(
      within(main()).getByText(
        'Monthly cap: 2,000,000 tokens, 7% used. An instance admin sets the cap.',
      ),
    ).toBeInTheDocument();
  });

  it('the workspace owner turns AI off', async () => {
    const { calls } = aiServer({ instanceRole: 'member' });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    const toggle = await within(main()).findByRole('switch', { name: 'Use AI in this workspace' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(
      within(main()).getByText(
        "Uses Claude · claude-opus-5-5, the instance's default. Members see AI buttons and the ✦ panel.",
      ),
    ).toBeInTheDocument();
    await user.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    const patch = calls.find((c) => c.method === 'PATCH' && c.path === '/api/ai/settings');
    expect(patch?.body).toEqual({ enabled: false });
  });

  it('usage by feature with the cap', async () => {
    const { calls } = aiServer({
      extra: {
        'PATCH /api/instance/ai/workspaces/w-team': ({ body }) => ({
          body: { enabled: true, ...(body as object) },
        }),
      },
    });
    const user = userEvent.setup();
    await renderApp('/settings/ai');
    const table = await within(main()).findByRole('table', { name: 'Usage in January 2027' });
    const explain = within(table).getByRole('row', { name: /Explain this failure/ });
    expect(within(explain).getByText('61,240')).toBeInTheDocument();
    const total = within(table).getByRole('row', { name: /Total/ });
    expect(within(total).getByText('36')).toBeInTheDocument();
    const cap = within(main()).getByLabelText('Monthly token cap for QA team');
    expect(cap).toHaveValue('2000000');
    expect(
      within(main()).getByText(
        "7% used. Leave empty for no cap. AI stops for the workspace until next month when it's reached.",
      ),
    ).toBeInTheDocument();
    await user.clear(cap);
    await user.click(within(main()).getByRole('button', { name: 'Save cap' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'PATCH' && c.path === '/api/instance/ai/workspaces/w-team')
          ?.body,
      ).toEqual({ monthlyTokenCap: null }),
    );
  });

  it('without a provider the workspace section says AI is not set up', async () => {
    aiServer({ providers: [], instanceRole: 'member' });
    await renderApp('/settings/ai');
    expect(
      await within(main()).findByText(
        "AI isn't set up. An instance admin can add a provider in Settings → AI.",
      ),
    ).toBeInTheDocument();
    expect(within(main()).queryByRole('switch')).not.toBeInTheDocument();
  });
});
