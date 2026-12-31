import { describe, expect, it } from 'vitest';
import { SNIPPET_KINDS, snippet } from './snippets.ts';

const input = {
  baseUrl: 'https://runvey.example.com',
  target: { kind: 'suite', name: "Bob's smoke" },
  environmentName: 'Staging',
} as const;

// rv_pat_ followed by a long run of token characters, built here so no scanner flags this file.
const TOKEN_SHAPE = new RegExp(`${['rv', 'pat'].join('_')}_[A-Za-z0-9_-]{8,}`);

describe('pipeline snippets', () => {
  it('GitHub Actions reads the token from the RUNVEY_TOKEN secret and writes JUnit', () => {
    const yaml = snippet('github', input);
    expect(yaml).toContain(`RUNVEY_TOKEN: ${'$'}{{ secrets.RUNVEY_TOKEN }}`);
    expect(yaml).toContain('--junit runvey-junit.xml');
    expect(yaml).toContain('https://runvey.example.com/api/ci/runvey-ci.sh');
  });

  it('GitLab reports the JUnit file as test results', () => {
    const yaml = snippet('gitlab', input);
    expect(yaml).toContain('junit: runvey-junit.xml');
    expect(yaml).toContain('--junit runvey-junit.xml');
  });

  it('quotes names for the shell, and leaves out --env when there is none', () => {
    const sh = snippet('shell', { ...input, environmentName: null });
    expect(sh).toContain(`runvey-ci.sh suite 'Bob'\\''s smoke' --junit runvey-junit.xml`);
    expect(sh).not.toContain('--env');
    expect(snippet('shell', input)).toContain("--env 'Staging'");
  });

  it('no snippet carries a token, only the RUNVEY_TOKEN name', () => {
    for (const kind of SNIPPET_KINDS) {
      const text = snippet(kind, input);
      expect(text).not.toMatch(TOKEN_SHAPE);
      expect(text).toContain('RUNVEY_TOKEN');
    }
  });
});
