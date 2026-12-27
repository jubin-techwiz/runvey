import { describe, expect, it } from 'vitest';
import { parseDefinitionText } from '../../src/imports/detect-format.ts';
import { parseYamlText, YamlTooSlowError } from '../../src/imports/yaml-parse.ts';

// An OpenAPI document in YAML of about `chars` characters.
const bigYaml = (chars: number) => {
  let y = 'openapi: 3.0.0\ninfo: {title: Big, version: "1"}\npaths:\n';
  for (let i = 0; y.length < chars; i++) {
    y += `  /p${i}:\n    get:\n      operationId: op${i}\n      responses:\n        "200":\n          description: ok\n`;
  }
  return y;
};

// The longest the event loop went without running a timer while `work` ran.
async function longestStall(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  return Math.max(longest, performance.now() - last);
}

describe('reading YAML', () => {
  it('a large YAML is read without stopping the server', async () => {
    const text = bigYaml(1.5 * 1024 * 1024); // about 1.5 s to read in place
    let doc: unknown;
    const stall = await longestStall(async () => {
      doc = await parseDefinitionText(text);
    });
    expect((doc as { paths: object }).paths).toHaveProperty('/p0');
    expect(stall).toBeLessThan(400);
  }, 30_000);

  it('reads the same document in a worker as in place', async () => {
    const text = bigYaml(20_000);
    const inPlace = await parseYamlText(text, { maxAliasCount: 100 });
    const inWorker = await parseYamlText(text, { maxAliasCount: 100, inlineChars: 0 });
    expect(inWorker).toEqual(inPlace);
  });

  it('a YAML that takes too long is refused with a way out', async () => {
    const text = bigYaml(1024 * 1024);
    await expect(
      parseYamlText(text, { maxAliasCount: 100, inlineChars: 0, deadlineMs: 20 }),
    ).rejects.toBeInstanceOf(YamlTooSlowError);
    await expect(parseDefinitionText(text, { inlineChars: 0, deadlineMs: 20 })).rejects.toThrow(
      'This YAML is too large to read in time. Convert it to JSON',
    );
  });

  it('syntax errors from the worker read as before', async () => {
    await expect(
      parseDefinitionText(`a: [1, 2\n${' '.repeat(300_000)}`, { inlineChars: 0 }),
    ).rejects.toThrow("This isn't valid JSON or YAML");
  });
});
