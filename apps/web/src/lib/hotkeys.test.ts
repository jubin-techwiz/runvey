import { fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useHotkey } from './hotkeys.ts';

function setPlatform(platform: string) {
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
}

afterEach(() => setPlatform('MacIntel'));

describe('useHotkey', () => {
  it('ctrl+k opens on non-mac', () => {
    setPlatform('Win32');
    const handler = vi.fn();
    renderHook(() => useHotkey('mod+k', handler));
    const notPrevented = fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(handler).toHaveBeenCalledOnce();
    expect(notPrevented).toBe(false);
  });

  it('meta+k ignored on non-mac', () => {
    setPlatform('Win32');
    const handler = vi.fn();
    renderHook(() => useHotkey('mod+k', handler));
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(handler).not.toHaveBeenCalled();
  });

  it('meta+k works on mac', () => {
    setPlatform('MacIntel');
    const handler = vi.fn();
    renderHook(() => useHotkey('mod+k', handler));
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(handler).toHaveBeenCalledOnce();
  });

  it('g sequence ignored in inputs', () => {
    const handler = vi.fn();
    renderHook(() => useHotkey('g r', handler));
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'g' });
    fireEvent.keyDown(input, { key: 'r' });
    expect(handler).not.toHaveBeenCalled();
    input.remove();
  });

  it('mod+k allowed in inputs when allowInInputs', () => {
    const handler = vi.fn();
    renderHook(() => useHotkey('mod+k', handler, { allowInInputs: true }));
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    expect(handler).toHaveBeenCalledOnce();
    input.remove();
  });

  it('question mark matches shift+/', () => {
    const handler = vi.fn();
    renderHook(() => useHotkey('shift+/', handler));
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(handler).toHaveBeenCalledOnce();
  });
});
