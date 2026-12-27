import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderShell } from '@/test/render.tsx';
import { TOOLS } from '@/tools/registry.ts';

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
});

async function openPalette() {
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  return screen.findByRole('dialog', { name: 'Search Runvey' });
}

describe('CommandPalette', () => {
  it('mod+k opens palette', async () => {
    await renderShell('/');
    await openPalette();
    expect(screen.getByPlaceholderText('Search pages, tools and actions…')).toHaveFocus();
  });

  it('filters by text', async () => {
    await renderShell('/');
    const dialog = await openPalette();
    await userEvent.type(within(dialog).getByRole('combobox'), 'cron');
    const tools = within(dialog).getByRole('group', { name: 'Tools' });
    expect(
      within(tools)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Cron Studio']);
  });

  it('shows the empty result', async () => {
    await renderShell('/');
    const dialog = await openPalette();
    await userEvent.type(within(dialog).getByRole('combobox'), 'zzzz');
    expect(within(dialog).getByText('No results for "zzzz"')).toBeInTheDocument();
  });

  it('enter navigates', async () => {
    const { router } = await renderShell('/');
    const dialog = await openPalette();
    await userEvent.type(within(dialog).getByRole('combobox'), 'Runs{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs'));
    expect(screen.queryByRole('dialog', { name: 'Search Runvey' })).toBeNull();
  });

  it('escape closes and restores focus', async () => {
    await renderShell('/');
    const search = screen.getByRole('button', { name: /Search/ });
    search.focus();
    await userEvent.click(search);
    await screen.findByRole('dialog', { name: 'Search Runvey' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search Runvey' })).toBeNull());
    // Radix FocusScope returns focus on a zero-delay timer after unmount.
    await waitFor(() => expect(search).toHaveFocus());
  });

  it('theme action applies', async () => {
    await renderShell('/');
    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole('option', { name: 'Theme: dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('tools registry ids are unique and url-safe', () => {
    const ids = TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
    expect(ids).toEqual([
      'diff-studio',
      'cron-studio',
      'base64',
      'code-snippet-generator',
      'content-rewriter',
      'document-converter',
      'html-ftl-viewer',
    ]);
  });
});
