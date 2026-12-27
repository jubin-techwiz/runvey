import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderShell } from '@/test/render.tsx';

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

  it('question mark opens shortcuts', async () => {
    await renderShell('/');
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const row = within(dialog).getByText('Go to Runs').closest('tr');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('G');
    expect(row?.textContent).toContain('R');
  });
});
