import { describe, expect, it } from 'vitest';
import { trimTrailingSlashes } from '../src/util/text.ts';

describe('trimTrailingSlashes', () => {
  it('removes slashes at the end only', () => {
    expect(trimTrailingSlashes('https://a.example/v1///')).toBe('https://a.example/v1');
    expect(trimTrailingSlashes('https://a.example')).toBe('https://a.example');
    expect(trimTrailingSlashes('///')).toBe('');
    expect(trimTrailingSlashes('')).toBe('');
  });

  it('takes linear time on many slashes not at the end', () => {
    const text = `${'/'.repeat(200_000)}x`;
    const started = performance.now();
    expect(trimTrailingSlashes(text)).toBe(text);
    expect(performance.now() - started).toBeLessThan(100);
  });
});
