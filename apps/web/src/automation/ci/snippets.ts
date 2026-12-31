import type { TestKind } from '@runvey/contracts';

export const SNIPPET_KINDS = ['shell', 'github', 'gitlab'] as const;
export type SnippetKind = (typeof SNIPPET_KINDS)[number];

export const SNIPPET_LABEL: Record<SnippetKind, string> = {
  shell: 'Shell',
  github: 'GitHub Actions',
  gitlab: 'GitLab CI',
};

export type SnippetInput = {
  baseUrl: string;
  target: { kind: TestKind; name: string };
  environmentName: string | null;
};

const JUNIT = 'runvey-junit.xml';
// GitHub's expression syntax, spelled out so it isn't mistaken for a template placeholder.
const GITHUB_SECRET = ['$', '{{ secrets.RUNVEY_TOKEN }}'].join('');

// One shell word: single quotes, with any ' inside closed, escaped and reopened.
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

function command({ target, environmentName }: SnippetInput): string[] {
  const run = [
    'bash runvey-ci.sh',
    target.kind,
    quote(target.name),
    ...(environmentName ? ['--env', quote(environmentName)] : []),
    '--junit',
    JUNIT,
  ].join(' ');
  return ['curl -fsSL "$RUNVEY_URL/api/ci/runvey-ci.sh" -o runvey-ci.sh', run];
}

// What a pipeline runs to start a Runvey run, wait for it and keep its JUnit report. The token
// always comes from a CI secret named RUNVEY_TOKEN, never from the file.
export function snippet(kind: SnippetKind, input: SnippetInput): string {
  const [download, run] = command(input);
  const scriptUrl = `${input.baseUrl}/api/ci/runvey-ci.sh`;
  switch (kind) {
    case 'shell':
      return [
        `# Needs bash, curl and jq. RUNVEY_TOKEN comes from your CI's secret store.`,
        `# The script: ${scriptUrl}`,
        `export RUNVEY_URL=${quote(input.baseUrl)}`,
        download,
        run,
      ].join('\n');
    case 'github':
      return [
        '- name: Run Runvey tests',
        '  env:',
        `    RUNVEY_URL: ${input.baseUrl}`,
        `    RUNVEY_TOKEN: ${GITHUB_SECRET}`,
        `  # The script: ${scriptUrl}`,
        '  run: |',
        `    ${download}`,
        `    ${run}`,
      ].join('\n');
    case 'gitlab':
      return [
        'runvey:',
        '  image: alpine:3',
        '  # RUNVEY_TOKEN: a masked CI/CD variable in the project settings.',
        '  variables:',
        `    RUNVEY_URL: ${input.baseUrl}`,
        '  before_script:',
        '    - apk add --no-cache bash curl jq',
        '  script:',
        `    # The script: ${scriptUrl}`,
        `    - ${download}`,
        `    - ${run}`,
        '  artifacts:',
        '    when: always',
        '    reports:',
        `      junit: ${JUNIT}`,
      ].join('\n');
  }
}
