import { describe, expect, it } from 'vitest';
import { toCurl } from '../../src/execution/curl.ts';

const form = (
  fields: { name: string; value: string }[],
  files: { field: string; filename: string }[],
) => toCurl({ method: 'POST', url: 'https://a.example/up', headers: {}, form: { fields, files } });

describe('toCurl with a form', () => {
  // -F reads a local file when a value starts with @ or <; a pasted command must send the text.
  it('sends field values as text, even when they start with @ or <', () => {
    expect(
      form(
        [
          { name: 'note', value: '@/etc/passwd' },
          { name: 'q', value: '<x' },
        ],
        [],
      ),
    ).toBe(
      "curl -X POST 'https://a.example/up' --form-string 'note=@/etc/passwd' --form-string 'q=<x'",
    );
  });

  // -F splits a file name at ; and , unless it is in double quotes.
  it('quotes file names so ; , and " stay part of the name', () => {
    expect(form([], [{ field: 'file', filename: 'a;type=text/html,b"c.csv' }])).toBe(
      `curl -X POST 'https://a.example/up' -F 'file=@"a;type=text/html,b\\"c.csv"'`,
    );
  });
});
