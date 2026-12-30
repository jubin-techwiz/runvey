import { describe, expect, it } from 'vitest';
import { ActionFailed, LadderFailure, withFallbacks } from '../../src/browser/fallbacks.ts';

const timeout = (selector: string) =>
  new ActionFailed(
    `locator.waitFor: Timeout 2000ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator('${selector}')\u001b[22m\n`,
    false,
  );

describe('withFallbacks', () => {
  it('a ladder that finds nothing names the primary, the time and the fallbacks', async () => {
    let clock = 0;
    const now = () => clock;
    const attempt = async (selector: string) => {
      // Six attempts in all (two passes of three selectors), 12.3 s between the first and the end.
      clock += 2050;
      throw timeout(selector);
    };
    const err = await withFallbacks(
      { primary: '#buy', fallbacks: ['[data-test=buy]', 'text=Buy'], timeoutMs: 30_000 },
      attempt,
      { now },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LadderFailure);
    expect(err).toBeInstanceOf(ActionFailed);
    expect((err as ActionFailed).landed).toBe(false);
    expect((err as Error).message).toBe(
      'nothing matched #buy within 12.3 s (2 fallback selectors also tried).',
    );
  });

  it('one fallback is named in the singular', async () => {
    const err = await withFallbacks(
      { primary: '#buy', fallbacks: ['text=Buy'], timeoutMs: 1000 },
      async (selector) => {
        throw timeout(selector);
      },
      { now: () => 0 },
    ).catch((e: unknown) => e);
    expect((err as Error).message).toBe(
      'nothing matched #buy within 0.0 s (1 fallback selector also tried).',
    );
  });

  it('a selector with no fallbacks keeps its own message, cleaned', async () => {
    const err = await withFallbacks(
      { primary: '#a', fallbacks: [], timeoutMs: 1000 },
      async (selector) => {
        throw timeout(selector);
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ActionFailed);
    expect(err).not.toBeInstanceOf(LadderFailure);
    expect((err as Error).message).not.toContain('\u001b');
    expect((err as Error).message).toContain("waiting for locator('#a')");
  });

  it('a fallback that landed is not reported as nothing matched', async () => {
    const err = await withFallbacks(
      { primary: '#buy', fallbacks: ['text=Buy'], timeoutMs: 1000 },
      async (selector) => {
        if (selector === '#buy') throw timeout(selector);
        throw new ActionFailed('The click landed, but no response came.', true);
      },
    ).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(LadderFailure);
    expect((err as Error).message).toBe('The click landed, but no response came.');
  });
});
