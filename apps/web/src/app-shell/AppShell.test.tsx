import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, renderShell } from '@/test/render.tsx';

describe('AppShell', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  });

  it('primary nav has exactly five items in order', async () => {
    await renderShell('/');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const primary = within(within(nav).getByRole('list', { name: 'Primary' }))
      .getAllByRole('link')
      .map((a) => a.textContent?.trim());
    expect(primary).toEqual(['Home', 'Runs', 'Tests', 'APIs', 'Automation']);
    expect(within(nav).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });

  it('active item marked', async () => {
    await renderShell('/runs');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Runs' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it('mod+j toggles ai panel', async () => {
    await renderShell('/');
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true });
    expect(await screen.findByRole('dialog', { name: 'AI assistant' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'AI assistant' })).toBeNull());
  });

  it('skip link first', async () => {
    await renderShell('/');
    const user = userEvent.setup();
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveFocus();
    await user.click(skip);
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('no studio branding in chrome', async () => {
    const { container } = await renderShell('/');
    expect(container.textContent).not.toContain('Foundry');
  });

  it('g r navigates to runs', async () => {
    const { router } = await renderShell('/');
    fireEvent.keyDown(document.body, { key: 'g' });
    fireEvent.keyDown(document.body, { key: 'r' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs'));
  });

  it('g then a pause does not navigate', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { router } = await renderShell('/');
    fireEvent.keyDown(document.body, { key: 'g' });
    act(() => vi.setSystemTime(Date.now() + 1100));
    fireEvent.keyDown(document.body, { key: 'r' });
    expect(router.state.location.pathname).toBe('/');
    vi.useRealTimers();
  });

  it('the shortcuts dialog lists the go-to keys', async () => {
    await renderShell('/');
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    const sheet = await screen.findByRole('dialog', { name: 'Help' });
    await userEvent.click(within(sheet).getByRole('button', { name: /Keyboard shortcuts/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const row = within(dialog).getByText('Go to Runs').closest('tr');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('G');
    expect(row?.textContent).toContain('R');
  });
});

describe('focus returns after an overlay closes', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  });

  async function closeWithEscapeAndExpectFocus(opener: HTMLElement, dialogName: string | RegExp) {
    await screen.findByRole('dialog', { name: dialogName });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  }

  it('AI panel', async () => {
    await renderShell('/');
    const opener = screen.getByRole('button', { name: 'AI assistant' });
    await userEvent.click(opener);
    await closeWithEscapeAndExpectFocus(opener, 'AI assistant');
  });

  it('Help sheet', async () => {
    await renderShell('/');
    const opener = screen.getByRole('button', { name: 'Help' });
    await userEvent.click(opener);
    await closeWithEscapeAndExpectFocus(opener, 'Help');
  });

  it('shortcuts dialog', async () => {
    await renderShell('/');
    const opener = screen.getByRole('button', { name: 'Help' });
    await userEvent.click(opener);
    const sheet = await screen.findByRole('dialog', { name: 'Help' });
    await userEvent.click(within(sheet).getByRole('button', { name: /Keyboard shortcuts/ }));
    // The sheet that opened it is gone, so focus goes back to the Help button.
    await closeWithEscapeAndExpectFocus(opener, 'Keyboard shortcuts');
  });

  it('mobile drawer', async () => {
    await renderShell('/');
    const opener = screen.getByRole('button', { name: 'Menu' });
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    await closeWithEscapeAndExpectFocus(opener, 'Runvey');
  });

  it('mobile drawer holds the workspace and environment controls', async () => {
    await renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Runvey' });
    expect(
      await within(drawer).findByRole('button', { name: 'Workspace: Personal' }),
    ).toBeInTheDocument();
    expect(
      within(drawer).getByRole('button', { name: 'Environment: No environment' }),
    ).toBeInTheDocument();
  });
});
