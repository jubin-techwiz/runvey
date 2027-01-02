import { describe, expect, it } from 'vitest';
import { SNIPPET_LANGS, type SnippetRequest, snippet } from './templates.ts';

// Quotes of both kinds, a newline and non-ASCII text: each must stay valid in every language.
const BODY = '{\n  "name": "O\'Brien \\"Q\\"",\n  "note": "café ✓"\n}';
const POST: SnippetRequest = {
  method: 'POST',
  url: 'https://api.example.com/items?x=1',
  headers: [
    ['Content-Type', 'application/json'],
    ['Authorization', 'Bearer {{token}}'],
  ],
  body: BODY,
};
const GET: SnippetRequest = {
  method: 'GET',
  url: 'https://api.example.com/items',
  headers: [],
  body: null,
};
const Q = JSON.stringify(BODY);

describe('snippets', () => {
  it('curl', () => {
    expect(snippet(POST, 'curl')).toBe(
      [
        "curl -X POST 'https://api.example.com/items?x=1' \\",
        "  -H 'Content-Type: application/json' \\",
        "  -H 'Authorization: Bearer {{token}}' \\",
        `  --data-raw '${BODY.replaceAll("'", "'\\''")}'`,
      ].join('\n'),
    );
    expect(snippet(GET, 'curl')).toBe("curl 'https://api.example.com/items'");
  });

  it('JavaScript fetch', () => {
    expect(snippet(POST, 'js-fetch')).toBe(
      [
        'const response = await fetch("https://api.example.com/items?x=1", {',
        '  method: "POST",',
        '  headers: {',
        '    "Content-Type": "application/json",',
        '    "Authorization": "Bearer {{token}}",',
        '  },',
        `  body: ${Q},`,
        '});',
        'console.log(response.status, await response.text());',
      ].join('\n'),
    );
  });

  it('Python requests', () => {
    expect(snippet(POST, 'python-requests')).toBe(
      [
        'import requests',
        '',
        'response = requests.request(',
        '    "POST",',
        '    "https://api.example.com/items?x=1",',
        '    headers={',
        '        "Content-Type": "application/json",',
        '        "Authorization": "Bearer {{token}}",',
        '    },',
        `    data=${Q}.encode("utf-8"),`,
        ')',
        'print(response.status_code, response.text)',
      ].join('\n'),
    );
  });

  it('Java HttpClient', () => {
    expect(snippet(POST, 'java-httpclient')).toBe(
      [
        'import java.net.URI;',
        'import java.net.http.HttpClient;',
        'import java.net.http.HttpRequest;',
        'import java.net.http.HttpResponse;',
        '',
        'HttpClient client = HttpClient.newHttpClient();',
        'HttpRequest request = HttpRequest.newBuilder()',
        '    .uri(URI.create("https://api.example.com/items?x=1"))',
        '    .header("Content-Type", "application/json")',
        '    .header("Authorization", "Bearer {{token}}")',
        `    .method("POST", HttpRequest.BodyPublishers.ofString(${Q}))`,
        '    .build();',
        'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
        'System.out.println(response.statusCode() + " " + response.body());',
      ].join('\n'),
    );
  });

  it('C# HttpClient', () => {
    expect(snippet(POST, 'csharp-httpclient')).toBe(
      [
        'using System.Net.Http.Headers;',
        '',
        'using var client = new HttpClient();',
        'using var request = new HttpRequestMessage(new HttpMethod("POST"), "https://api.example.com/items?x=1");',
        'request.Headers.TryAddWithoutValidation("Authorization", "Bearer {{token}}");',
        `request.Content = new StringContent(${Q});`,
        'request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse("application/json");',
        'using var response = await client.SendAsync(request);',
        'Console.WriteLine($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");',
      ].join('\n'),
    );
  });

  it('Go net/http', () => {
    expect(snippet(POST, 'go-nethttp')).toBe(
      [
        'package main',
        '',
        'import (',
        '\t"fmt"',
        '\t"io"',
        '\t"net/http"',
        '\t"strings"',
        ')',
        '',
        'func main() {',
        `\tbody := strings.NewReader(${Q})`,
        '\treq, err := http.NewRequest("POST", "https://api.example.com/items?x=1", body)',
        '\tif err != nil {',
        '\t\tpanic(err)',
        '\t}',
        '\treq.Header.Add("Content-Type", "application/json")',
        '\treq.Header.Add("Authorization", "Bearer {{token}}")',
        '\tres, err := http.DefaultClient.Do(req)',
        '\tif err != nil {',
        '\t\tpanic(err)',
        '\t}',
        '\tdefer res.Body.Close()',
        '\tout, _ := io.ReadAll(res.Body)',
        '\tfmt.Println(res.StatusCode, string(out))',
        '}',
      ].join('\n'),
    );
  });

  it.each(SNIPPET_LANGS)('{{token}} stays as written: %s', (lang) => {
    expect(snippet(POST, lang)).toContain('Bearer {{token}}');
  });

  it.each(SNIPPET_LANGS)('GET without a body has no body code: %s', (lang) => {
    const out = snippet(GET, lang);
    for (const bodyCode of [
      '--data',
      'body:',
      'data=',
      'BodyPublishers.ofString(',
      'StringContent',
      'NewReader',
    ])
      expect(out).not.toContain(bodyCode);
    expect(out).toContain('https://api.example.com/items');
  });

  it('a lone surrogate never reaches the snippet', () => {
    const out = snippet({ ...POST, body: `a${String.fromCharCode(0xd800)}b` }, 'go-nethttp');
    expect(out).toContain('"a\uFFFDb"');
  });
});
