import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { renderApp, renderShell } from '@/test/render.tsx';
import { screenFor } from './screen-for.ts';

const summary = (id: string, title: string, collection: string, type = 'how-to') => ({
  id,
  title,
  summary: `About ${title}.`,
  collection,
  type,
});
const INSTALL = summary('install', 'Install Runvey', 'getting-started', 'tutorial');
const SCHEDULES = summary('schedules', 'Schedule a test or suite', 'automation');
const HELP_INDEX = {
  collections: [
    { key: 'getting-started', title: 'Getting started', order: 1 },
    { key: 'automation', title: 'Automation', order: 2 },
  ],
  types: ['tutorial', 'how-to', 'concept', 'troubleshooting', 'reference'],
  articles: [INSTALL, SCHEDULES],
  screens: [
    { route: '/automation', tab: null, articles: ['schedules'] },
    { route: '/', tab: null, articles: ['install'] },
  ],
};
const SCHEDULES_ARTICLE = {
  ...SCHEDULES,
  markdown:
    'Run tests on their own.\n\n## Create a schedule\n\nGo to **Automation** and choose **New schedule**.\n\n## Pick when it runs\n\nType a cron expression. See [Install Runvey](/help/install).\n',
  sections: [
    { anchor: 'create-a-schedule', title: 'Create a schedule' },
    { anchor: 'pick-when-it-runs', title: 'Pick when it runs' },
  ],
  related: [INSTALL],
};
const WHATS_NEW = {
  releases: [
    { version: '0.4.0', date: '2027-01-02', features: ['Explain a failed run with AI'] },
    { version: '0.3.0', date: '2026-12-31', features: ['Edit a workflow on the canvas'] },
  ],
};
const HIT = {
  articleId: 'schedules',
  articleTitle: 'Schedule a test or suite',
  anchor: 'pick-when-it-runs',
  sectionTitle: 'Pick when it runs',
  snippet: 'Type a cron expression.',
};

function install() {
  return installFakeApi({
    'GET /api/help': () => ({ body: HELP_INDEX }),
    'GET /api/help/whats-new': () => ({ body: WHATS_NEW }),
    'GET /api/help/search': (call) => ({
      body: { hits: call.path.includes('q=cron') ? [HIT] : [] },
    }),
    'GET /api/help/articles/schedules': () => ({ body: SCHEDULES_ARTICLE }),
    'GET /api/help/articles/nope': () => ({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'There is no help article with that id.' } },
    }),
  });
}

const openSheet = async () => {
  fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
  return screen.findByRole('dialog', { name: 'Help' });
};

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  localStorage.clear();
  install();
});

describe('Help sheet', () => {
  it('? opens the Help sheet and not inside an input', async () => {
    await renderShell('/');
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: '?', shiftKey: true });
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
    input.remove();
    const sheet = await openSheet();
    expect(within(sheet).getByRole('searchbox', { name: 'Search help' })).toBeInTheDocument();
  });

  it('For this page follows the route and the tab', async () => {
    await renderShell('/automation');
    const sheet = await openSheet();
    const section = await within(sheet).findByRole('region', { name: 'For this page' });
    expect(within(section).getByRole('link', { name: /Schedule a test or suite/ })).toHaveAttribute(
      'href',
      '/help/schedules',
    );
    const screens = [
      { route: '/tests/$testId', tab: null, articles: ['a'] },
      { route: '/tests/$testId', tab: 'steps', articles: ['b'] },
      { route: '/automation', tab: null, articles: ['c'] },
    ];
    expect(screenFor('/tests/t1', {}, screens)?.articles).toEqual(['a']);
    expect(screenFor('/tests/t1', { tab: 'steps' }, screens)?.articles).toEqual(['b']);
    expect(screenFor('/automation/', {}, screens)?.articles).toEqual(['c']);
    expect(screenFor('/runs', {}, screens)).toBeUndefined();
  });

  it('search shows hits that link to the section', async () => {
    await renderShell('/');
    const sheet = await openSheet();
    await userEvent.type(within(sheet).getByRole('searchbox', { name: 'Search help' }), 'cron');
    const link = await within(sheet).findByRole('link', { name: /Schedule a test or suite/ });
    expect(link).toHaveAttribute('href', '/help/schedules#pick-when-it-runs');
    expect(within(sheet).getByText('1 result')).toBeInTheDocument();
    await userEvent.clear(within(sheet).getByRole('searchbox', { name: 'Search help' }));
    await userEvent.type(within(sheet).getByRole('searchbox', { name: 'Search help' }), 'zzz');
    expect(await within(sheet).findByText('No articles match “zzz”')).toBeInTheDocument();
  });

  it("What's new shows a dot until opened", async () => {
    await renderShell('/');
    expect(await screen.findByTestId('whats-new-dot')).toBeInTheDocument();
    const sheet = await openSheet();
    expect(await within(sheet).findByText('Explain a failed run with AI')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('whats-new-dot')).toBeNull());
    expect(localStorage.getItem('runvey.whatsNewSeen')).toBe('0.4.0');
  });

  it('Keyboard shortcuts opens the shortcuts dialog', async () => {
    await renderShell('/');
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: /Keyboard shortcuts/ }));
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
  });

  it('the sheet and the ✦ panel are never open together', async () => {
    await renderShell('/');
    await openSheet();
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true });
    expect(await screen.findByTestId('ai-panel')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull());
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true });
    await waitFor(() => expect(screen.queryByTestId('ai-panel')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(await screen.findByRole('dialog', { name: 'Help' })).toBeInTheDocument();
    expect(screen.queryByTestId('ai-panel')).toBeNull();
  });
});

describe('Help Center pages', () => {
  it('the article page renders sections, contents and related', async () => {
    await renderApp('/help/schedules');
    const main = screen.getByRole('main');
    expect(
      await within(main).findByRole('heading', { level: 1, name: 'Schedule a test or suite' }),
    ).toBeInTheDocument();
    expect(
      within(main).getByRole('heading', { level: 2, name: 'Create a schedule' }),
    ).toHaveAttribute('id', 'create-a-schedule');
    const contents = within(main).getByRole('navigation', { name: 'On this page' });
    expect(within(contents).getByRole('link', { name: 'Pick when it runs' })).toHaveAttribute(
      'href',
      '#pick-when-it-runs',
    );
    const related = within(main).getByRole('region', { name: 'Related' });
    expect(within(related).getByRole('link', { name: /Install Runvey/ })).toHaveAttribute(
      'href',
      '/help/install',
    );
    // Links between articles stay in the app and don't show their address.
    expect(within(main).getAllByRole('link', { name: 'Install Runvey' })[0]).toHaveAttribute(
      'href',
      '/help/install',
    );
    expect(within(main).getByRole('link', { name: 'Automation' })).toHaveAttribute(
      'href',
      '/help/c/automation',
    );
  });

  it('an unknown article shows not found', async () => {
    await renderApp('/help/nope');
    expect(
      await screen.findByRole('heading', { name: "This article doesn't exist" }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Help Center' })).toHaveAttribute('href', '/help');
  });

  it('/help/ask redirects to /help', async () => {
    const { router } = await renderApp('/help/ask');
    await waitFor(() => expect(router.state.location.pathname).toBe('/help'));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Help Center' }),
    ).toBeInTheDocument();
  });

  it('the Help Center lists collections and a collection lists its articles', async () => {
    const { router } = await renderApp('/help');
    const main = screen.getByRole('main');
    await userEvent.click(await within(main).findByRole('link', { name: /Automation/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/help/c/automation'));
    expect(
      await within(main).findByRole('link', { name: /Schedule a test or suite/ }),
    ).toHaveAttribute('href', '/help/schedules');
  });
});

describe('⌘K', () => {
  it('⌘K lists help articles for a query', async () => {
    await renderShell('/');
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Search Runvey' });
    await userEvent.type(within(dialog).getByRole('combobox'), 'cron');
    const group = await within(dialog).findByRole('group', { name: 'Help articles' });
    expect(within(group).getByRole('option', { name: /Pick when it runs/ })).toBeInTheDocument();
  });
});
