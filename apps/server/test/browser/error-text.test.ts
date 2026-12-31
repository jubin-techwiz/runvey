import { describe, expect, it } from 'vitest';
import { cleanErrorText } from '../../src/browser/error-text.ts';

describe('cleanErrorText', () => {
  it('terminal colour codes are removed', () => {
    const raw =
      "locator.waitFor: Timeout 2000ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator('#a')\u001b[22m\n";
    expect(cleanErrorText(raw)).toBe(
      "locator.waitFor: Timeout 2000ms exceeded.\nCall log:\n  - waiting for locator('#a')",
    );
  });

  it('trailing spaces on each line are removed', () => {
    expect(cleanErrorText('one  \ntwo\t\nthree')).toBe('one\ntwo\nthree');
  });
});
