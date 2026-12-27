import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'check-dco.mjs');

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

// A repo with a base commit, then one commit per message; returns the dir and base sha.
function repo(messages) {
  const dir = mkdtempSync(join(tmpdir(), 'dco-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'user.name', 'Dev');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  const base = git(dir, 'rev-parse', 'HEAD');
  messages.forEach((m, i) => {
    writeFileSync(join(dir, `f${i}.txt`), String(i));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', m);
  });
  return { dir, base };
}

function run(cwd, args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe('check-dco', () => {
  it('passes when every commit is signed off by its author', () => {
    const { dir, base } = repo(['feat: a\n\nSigned-off-by: Dev <dev@example.com>']);
    const r = run(dir, [`${base}..HEAD`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('1 commit(s) signed off');
  });

  it('fails a commit without a sign-off', () => {
    const { dir, base } = repo([
      'feat: signed\n\nSigned-off-by: Dev <dev@example.com>',
      'fix: unsigned',
    ]);
    const r = run(dir, [`${base}..HEAD`]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('fix: unsigned');
    expect(r.out).not.toContain('feat: signed');
  });

  it('fails a sign-off for someone other than the author', () => {
    const { dir, base } = repo(['feat: a\n\nSigned-off-by: Other <other@example.com>']);
    expect(run(dir, [`${base}..HEAD`]).code).toBe(1);
  });

  it('accepts a sign-off whose email differs only in case', () => {
    const { dir, base } = repo(['feat: a\n\nSigned-off-by: Dev <DEV@Example.com>']);
    expect(run(dir, [`${base}..HEAD`]).code).toBe(0);
  });

  it('needs a range', () => {
    const { dir } = repo([]);
    expect(run(dir, []).code).toBe(2);
  });
});
