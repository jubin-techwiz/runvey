import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'check-banned-terms.mjs');
const TERM = 'forbidden-example-term';

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
}

function repo(files, message = 'chore: test') {
  const dir = mkdtempSync(join(tmpdir(), 'banned-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return dir;
}

function run(cwd, args = [], env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: cwd, RUNVEY_BANNED_TERMS: TERM, ...env },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe('check-banned-terms', () => {
  it('flags a tracked file containing a term', () => {
    const dir = repo({ 'a.txt': 'x Forbidden-Example-Term y\n' });
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('a.txt:1');
    expect(r.out).toContain('f***');
    expect(r.out.toLowerCase()).not.toContain(TERM);
  });

  it('passes a clean repo', () => {
    expect(run(repo({ 'a.txt': 'clean\n' })).code).toBe(0);
  });

  it('fails closed in CI without a list', () => {
    const dir = repo({ 'a.txt': 'clean\n' });
    expect(run(dir, [], { RUNVEY_BANNED_TERMS: '', CI: 'true' }).code).toBe(2);
  });

  it('checks only staged files with --staged', () => {
    const dir = repo({ 'a.txt': 'clean\n' });
    writeFileSync(join(dir, 'b.txt'), `${TERM}\n`);
    writeFileSync(join(dir, 'a.txt'), 'still clean\n');
    git(dir, 'add', 'a.txt');
    expect(run(dir, ['--staged']).code).toBe(0);
  });

  it('flags the commit message', () => {
    const dir = repo({ 'a.txt': 'clean\n' }, `chore: mention ${TERM}`);
    expect(run(dir).code).toBe(1);
  });

  it('flags a message file', () => {
    const dir = repo({ 'a.txt': 'clean\n' });
    writeFileSync(join(dir, 'MSG'), `feat: ${TERM}\n`);
    const r = run(dir, ['--message-file', join(dir, 'MSG')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('commit message');
  });
});
