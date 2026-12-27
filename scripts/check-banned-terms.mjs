#!/usr/bin/env node
// Fails when a tracked (or staged) file or the commit message contains a banned term.
// The list lives outside the repository: RUNVEY_BANNED_TERMS (newline-separated) or the file
// at RUNVEY_BANNED_TERMS_FILE (default ~/.config/runvey/banned-terms.txt).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const staged = args.includes('--staged');
const messageFileIndex = args.indexOf('--message-file');
const messageFile = messageFileIndex >= 0 ? args[messageFileIndex + 1] : undefined;

function loadTerms() {
  const fromEnv = process.env.RUNVEY_BANNED_TERMS;
  if (fromEnv?.trim()) return parse(fromEnv);
  const file =
    process.env.RUNVEY_BANNED_TERMS_FILE ||
    join(homedir(), '.config', 'runvey', 'banned-terms.txt');
  return existsSync(file) ? parse(readFileSync(file, 'utf8')) : [];
}

function parse(text) {
  return text
    .split(/\r?\n/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && !t.startsWith('#'));
}

function mask(term) {
  return `${term[0]}***`;
}

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const terms = loadTerms();
if (terms.length === 0) {
  if (process.env.CI === 'true') {
    console.error('check-banned-terms: no banned-terms list found in CI; failing closed.');
    process.exit(2);
  }
  console.warn(
    'check-banned-terms: no banned-terms list found; skipping (see docs/development/hygiene.md).',
  );
  process.exit(0);
}

const findings = [];

function scan(label, text) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const lower = line.toLowerCase();
    for (const term of terms) {
      if (lower.includes(term)) findings.push(`${label}:${i + 1} contains ${mask(term)}`);
    }
  });
}

if (messageFile) {
  scan('commit message', readFileSync(messageFile, 'utf8'));
} else {
  const files = (
    staged ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR') : git('ls-files')
  )
    .split('\n')
    .filter(Boolean);
  for (const file of files) {
    const text = staged
      ? git('show', `:${file}`)
      : existsSync(file)
        ? readFileSync(file, 'utf8')
        : '';
    if (text.includes('\0')) continue;
    scan(file, text);
  }
  if (!staged) scan('commit message', git('log', '-1', '--format=%B'));
}

if (findings.length > 0) {
  console.error(`check-banned-terms: ${findings.length} finding(s):`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`check-banned-terms: clean (${terms.length} term(s) checked).`);
