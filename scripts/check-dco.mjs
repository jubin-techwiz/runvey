#!/usr/bin/env node
// Developer Certificate of Origin check: every non-merge commit in the range must carry
// a "Signed-off-by:" line for its own author email (what `git commit -s` adds).
// Usage: node scripts/check-dco.mjs <base>..<head>   Exit 0 ok, 1 missing, 2 usage.
import { execFileSync } from 'node:child_process';

const range = process.argv[2];
if (!range?.includes('..')) {
  console.error('usage: node scripts/check-dco.mjs <base>..<head>');
  process.exit(2);
}

const RS = '\x1e';
const US = '\x1f';
const log = execFileSync(
  'git',
  ['log', '--no-merges', `--format=%h${US}%ae${US}%s${US}%B${RS}`, range],
  {
    encoding: 'utf8',
  },
);

const commits = log
  .split(RS)
  .map((c) => c.trim())
  .filter(Boolean)
  .map((c) => {
    const [sha, email, subject, body] = c.split(US);
    return { sha, email: (email ?? '').toLowerCase(), subject, body: body ?? '' };
  });

const missing = commits.filter(({ email, body }) => {
  const signers = [...body.matchAll(/^Signed-off-by:.*<([^>]+)>\s*$/gim)].map((m) =>
    m[1].toLowerCase(),
  );
  return !signers.includes(email);
});

if (missing.length > 0) {
  console.error(`check-dco: ${missing.length} commit(s) without a sign-off from their author:`);
  for (const c of missing) console.error(`  ${c.sha} ${c.subject}`);
  console.error(
    'Fix: git rebase --signoff <base>, then force-push your branch. See CONTRIBUTING.md.',
  );
  process.exit(1);
}
console.log(`check-dco: ${commits.length} commit(s) signed off.`);
