import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode } from 'react';

// A small Markdown subset for AI text: paragraphs, **bold**, *emphasis*, `code`, fenced code,
// bullet and numbered lists, and links. Everything is React text, so raw HTML shows as text.
// Images show their alt text only. A link is live only for http(s), and shows its URL too, so
// nobody clicks a link whose target they can't see.
//
// Help articles (anchors given) also get `##`/`###` headings, tables, and in-app links: a link
// to a path in Runvey (/help/…) stays in the app and shows no address.

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'h2'; text: string }
  | { kind: 'h3'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*```/;
const HEADING = /^(#{2,3}) +(.+?)\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

function blocksOf(text: string, article: boolean): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (FENCE.test(line)) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) code.push(lines[i++] ?? '');
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const heading = article ? HEADING.exec(line) : null;
    if (heading?.[1] && heading[2]) {
      flush();
      blocks.push(
        heading[1].length === 2
          ? { kind: 'h2', text: heading[2] }
          : { kind: 'h3', text: heading[2] },
      );
      continue;
    }
    if (article && TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) rows.push(cells(lines[i++] ?? ''));
      i--;
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const list = BULLET.test(line) ? 'ul' : NUMBERED.test(line) ? 'ol' : null;
    if (list) {
      flush();
      const pattern = list === 'ul' ? BULLET : NUMBERED;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(pattern, '$1'));
        i++;
      }
      i--;
      blocks.push({ kind: list, items });
      continue;
    }
    if (line.trim() === '') flush();
    else para.push(line);
  }
  flush();
  return blocks;
}

// Inline: `code`, ![alt](src), [text](url), **bold**, *em* / _em_. First match wins, left to right.
// A citation "[1]" (Ask AI) is matched last, and drawn only when the caller resolves it.
const INLINE =
  /`([^`\n]+)`|!\[([^\]\n]*)\]\([^)\n]*\)|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\b_([^_\n]+)_\b|\[(\d{1,2})\](?!\()/g;

const safeUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
};

// A path inside Runvey ("/help/install#start"), for article links.
const appPath = (url: string) => (/^\/(?!\/)[^\s]*$/.test(url) ? url : null);

type Cite = (n: number) => ReactNode | null;

function inline(text: string, article = false, cite?: Cite): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    last = at + m[0].length;
    const [, code, alt, linkText, url, bold, em, em2, citation] = m;
    if (citation !== undefined) {
      const drawn = cite?.(Number(citation));
      out.push(drawn ? <Fragment key={key++}>{drawn}</Fragment> : m[0]);
    } else if (code !== undefined) out.push(<code key={key++}>{code}</code>);
    else if (alt !== undefined) out.push(alt);
    else if (linkText !== undefined && url !== undefined) {
      const path = article ? appPath(url) : null;
      if (path) {
        const [to, hash] = path.split('#');
        out.push(
          <Link key={key++} to={to as never} {...(hash ? { hash } : {})}>
            {linkText}
          </Link>,
        );
        continue;
      }
      if (article && url.startsWith('#')) {
        out.push(
          <a key={key++} href={url}>
            {linkText}
          </a>,
        );
        continue;
      }
      const href = safeUrl(url);
      out.push(
        href ? (
          <a key={key++} href={href} target="_blank" rel="noreferrer noopener">
            {linkText === url ? href : `${linkText} (${href})`}
          </a>
        ) : (
          linkText
        ),
      );
    } else if (bold !== undefined)
      out.push(<strong key={key++}>{inline(bold, article, cite)}</strong>);
    else if (em !== undefined || em2 !== undefined)
      out.push(<em key={key++}>{inline(em ?? em2 ?? '', article, cite)}</em>);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function withBreaks(text: string, article: boolean, cite?: Cite): ReactNode[] {
  return text.split('\n').map((line, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: lines of one paragraph never reorder.
    <Fragment key={i}>
      {i > 0 ? <br /> : null}
      {inline(line, article, cite)}
    </Fragment>
  ));
}

// anchors: a help article's `##` section anchors, from the server, in order (its heading ids).
// cite: draws an Ask AI citation "[n]" (a link to its section); null leaves the text as it is.
export function SafeMarkdown({
  text,
  anchors,
  cite,
}: {
  text: string;
  anchors?: readonly string[];
  cite?: Cite;
}) {
  const article = anchors !== undefined;
  let section = 0;
  return (
    <div
      className={
        article
          ? 'help-prose grid gap-3 text-sm leading-relaxed text-text [&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-surface [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs'
          : 'ai-prose grid gap-2 text-sm leading-relaxed text-text [&_a]:text-primary [&_a]:underline [&_a]:break-all [&_code]:rounded [&_code]:bg-surface [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs'
      }
    >
      {blocksOf(text, article).map((b, i) => {
        // biome-ignore-start lint/suspicious/noArrayIndexKey: blocks of one text never reorder.
        if (b.kind === 'code')
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-md border border-border bg-surface p-2 font-mono text-xs"
            >
              <code className="bg-transparent p-0">{b.text}</code>
            </pre>
          );
        if (b.kind === 'p') return <p key={i}>{withBreaks(b.text, article, cite)}</p>;
        if (b.kind === 'h2' || b.kind === 'h3')
          return b.kind === 'h2' ? (
            <h2
              key={i}
              id={anchors?.[section++]}
              className="mt-4 scroll-mt-4 text-base font-semibold text-text"
            >
              {inline(b.text, article)}
            </h2>
          ) : (
            <h3 key={i} className="mt-2 text-sm font-semibold text-text">
              {inline(b.text, article)}
            </h3>
          );
        if (b.kind === 'table')
          return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b">
                    {b.head.map((c, j) => (
                      <th key={j} scope="col" className="px-2 py-1.5 font-semibold">
                        {inline(c, article)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r} className="border-b">
                      {row.map((c, j) => (
                        <td key={j} className="px-2 py-1.5 align-top">
                          {inline(c, article)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        const List = b.kind;
        return (
          <List key={i} className={List === 'ul' ? 'list-disc pl-5' : 'list-decimal pl-5'}>
            {b.items.map((item, j) => (
              <li key={j}>{inline(item, article, cite)}</li>
            ))}
          </List>
        );
        // biome-ignore-end lint/suspicious/noArrayIndexKey: blocks of one text never reorder.
      })}
    </div>
  );
}
