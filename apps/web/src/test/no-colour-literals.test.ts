// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = new URL('..', import.meta.url).pathname;
const ALLOWED = new Set(['theme/tokens.css']);
const COLOUR = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('colour literals', () => {
  it('appear only in theme/tokens.css', () => {
    const offenders = files(SRC)
      .map((path) => relative(SRC, path))
      .filter((rel) => !ALLOWED.has(rel) && !rel.endsWith('routeTree.gen.ts'))
      .filter((rel) => COLOUR.test(readFileSync(join(SRC, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
