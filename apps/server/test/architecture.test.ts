import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../src');
const ALLOWED = [`db${sep}`, `repositories${sep}`];

describe('architecture', () => {
  it('schema is imported only by repositories and db', () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => !ALLOWED.some((dir) => f.startsWith(dir)))
      .filter((f) => /from\s+['"][^'"]*db\/schema/.test(readFileSync(join(SRC, f), 'utf8')))
      .map((f) => relative(SRC, join(SRC, f)));
    expect(offenders, 'Read and write tables through a repository instead').toEqual([]);
  });
});
