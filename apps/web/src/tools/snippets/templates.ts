// A request as code in six languages. Everything is escaped for its language, so any body,
// header or URL gives code that parses. {{variables}} stay as written: nothing is resolved here,
// and secret values never are.

export type SnippetRequest = {
  method: string;
  url: string;
  headers: [string, string][];
  body: string | null;
};

export const SNIPPET_LANGS = [
  'curl',
  'js-fetch',
  'python-requests',
  'java-httpclient',
  'csharp-httpclient',
  'go-nethttp',
] as const;
export type SnippetLang = (typeof SNIPPET_LANGS)[number];

export const SNIPPET_LABELS: Record<SnippetLang, string> = {
  curl: 'curl',
  'js-fetch': 'JavaScript (fetch)',
  'python-requests': 'Python (requests)',
  'java-httpclient': 'Java (HttpClient)',
  'csharp-httpclient': 'C# (HttpClient)',
  'go-nethttp': 'Go (net/http)',
};

// Lone surrogates can't be written in every language's strings (Go refuses them).
const wellFormed = (s: string) =>
  s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');

// A double-quoted string literal. JSON's escapes (\" \\ \n \r \t \b \f \uXXXX) mean the same in
// JavaScript, Python, Java, C# and Go.
const q = (s: string) => JSON.stringify(wellFormed(s));
// A single-quoted shell word: ' becomes '\''.
const sh = (s: string) => `'${wellFormed(s).replaceAll("'", "'\\''")}'`;

const hasBody = (r: SnippetRequest) => r.body !== null && r.body !== '';

function curl(r: SnippetRequest): string {
  const lines = [`curl${r.method === 'GET' ? '' : ` -X ${r.method}`} ${sh(r.url)}`];
  for (const [name, value] of r.headers) lines.push(`  -H ${sh(`${name}: ${value}`)}`);
  if (hasBody(r)) lines.push(`  --data-raw ${sh(r.body ?? '')}`);
  return lines.join(' \\\n');
}

function jsFetch(r: SnippetRequest): string {
  const lines = [`const response = await fetch(${q(r.url)}, {`, `  method: ${q(r.method)},`];
  if (r.headers.length) {
    lines.push('  headers: {');
    for (const [name, value] of r.headers) lines.push(`    ${q(name)}: ${q(value)},`);
    lines.push('  },');
  }
  if (hasBody(r)) lines.push(`  body: ${q(r.body ?? '')},`);
  lines.push('});', 'console.log(response.status, await response.text());');
  return lines.join('\n');
}

function python(r: SnippetRequest): string {
  const lines = ['import requests', '', 'response = requests.request(', `    ${q(r.method)},`];
  lines.push(`    ${q(r.url)},`);
  if (r.headers.length) {
    lines.push('    headers={');
    for (const [name, value] of r.headers) lines.push(`        ${q(name)}: ${q(value)},`);
    lines.push('    },');
  }
  // Bytes, not str: requests would send a str body as Latin-1 and fail on other characters.
  if (hasBody(r)) lines.push(`    data=${q(r.body ?? '')}.encode("utf-8"),`);
  lines.push(')', 'print(response.status_code, response.text)');
  return lines.join('\n');
}

function java(r: SnippetRequest): string {
  const lines = [
    'import java.net.URI;',
    'import java.net.http.HttpClient;',
    'import java.net.http.HttpRequest;',
    'import java.net.http.HttpResponse;',
    '',
    'HttpClient client = HttpClient.newHttpClient();',
    'HttpRequest request = HttpRequest.newBuilder()',
    `    .uri(URI.create(${q(r.url)}))`,
  ];
  for (const [name, value] of r.headers) lines.push(`    .header(${q(name)}, ${q(value)})`);
  const publisher = hasBody(r)
    ? `HttpRequest.BodyPublishers.ofString(${q(r.body ?? '')})`
    : 'HttpRequest.BodyPublishers.noBody()';
  lines.push(
    `    .method(${q(r.method)}, ${publisher})`,
    '    .build();',
    'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
    'System.out.println(response.statusCode() + " " + response.body());',
  );
  return lines.join('\n');
}

function csharp(r: SnippetRequest): string {
  // .NET keeps Content-Type on the content, not on the request.
  const contentType = r.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1];
  const lines = [
    'using System.Net.Http.Headers;',
    '',
    'using var client = new HttpClient();',
    `using var request = new HttpRequestMessage(new HttpMethod(${q(r.method)}), ${q(r.url)});`,
  ];
  for (const [name, value] of r.headers) {
    if (name.toLowerCase() === 'content-type') continue;
    lines.push(`request.Headers.TryAddWithoutValidation(${q(name)}, ${q(value)});`);
  }
  if (hasBody(r)) {
    lines.push(`request.Content = new StringContent(${q(r.body ?? '')});`);
    if (contentType)
      lines.push(
        `request.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(${q(contentType)});`,
      );
  }
  lines.push(
    'using var response = await client.SendAsync(request);',
    'Console.WriteLine($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");',
  );
  return lines.join('\n');
}

function go(r: SnippetRequest): string {
  const body = hasBody(r);
  const imports = ['fmt', 'io', 'net/http', ...(body ? ['strings'] : [])];
  const lines = [
    'package main',
    '',
    'import (',
    ...imports.map((i) => `\t"${i}"`),
    ')',
    '',
    'func main() {',
  ];
  if (body) lines.push(`\tbody := strings.NewReader(${q(r.body ?? '')})`);
  lines.push(
    `\treq, err := http.NewRequest(${q(r.method)}, ${q(r.url)}, ${body ? 'body' : 'nil'})`,
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
  );
  for (const [name, value] of r.headers) lines.push(`\treq.Header.Add(${q(name)}, ${q(value)})`);
  lines.push(
    '\tres, err := http.DefaultClient.Do(req)',
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
    '\tdefer res.Body.Close()',
    '\tout, _ := io.ReadAll(res.Body)',
    '\tfmt.Println(res.StatusCode, string(out))',
    '}',
  );
  return lines.join('\n');
}

const TEMPLATES: Record<SnippetLang, (r: SnippetRequest) => string> = {
  curl,
  'js-fetch': jsFetch,
  'python-requests': python,
  'java-httpclient': java,
  'csharp-httpclient': csharp,
  'go-nethttp': go,
};

export function snippet(req: SnippetRequest, lang: SnippetLang): string {
  return TEMPLATES[lang](req);
}
