import { Fragment, type ReactNode } from 'react';

// A small Markdown subset for AI text: paragraphs, **bold**, *emphasis*, `code`, fenced code,
// bullet and numbered lists, and links. Everything is React text, so raw HTML shows as text.
// Images show their alt text only. A link is live only for http(s), and shows its URL too, so
// nobody clicks a link whose target they can't see.

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*```/;

function blocksOf(text: string): Block[] {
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
const INLINE =
  /`([^`\n]+)`|!\[([^\]\n]*)\]\([^)\n]*\)|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\b_([^_\n]+)_\b/g;

const safeUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
};

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    last = at + m[0].length;
    const [, code, alt, linkText, url, bold, em, em2] = m;
    if (code !== undefined) out.push(<code key={key++}>{code}</code>);
    else if (alt !== undefined) out.push(alt);
    else if (linkText !== undefined && url !== undefined) {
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
    } else if (bold !== undefined) out.push(<strong key={key++}>{inline(bold)}</strong>);
    else if (em !== undefined || em2 !== undefined)
      out.push(<em key={key++}>{inline(em ?? em2 ?? '')}</em>);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function withBreaks(text: string): ReactNode[] {
  return text.split('\n').map((line, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: lines of one paragraph never reorder.
    <Fragment key={i}>
      {i > 0 ? <br /> : null}
      {inline(line)}
    </Fragment>
  ));
}

export function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className="ai-prose grid gap-2 text-sm leading-relaxed text-text [&_a]:text-primary [&_a]:underline [&_a]:break-all [&_code]:rounded [&_code]:bg-surface [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs">
      {blocksOf(text).map((b, i) => {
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
        if (b.kind === 'p') return <p key={i}>{withBreaks(b.text)}</p>;
        const List = b.kind;
        return (
          <List key={i} className={List === 'ul' ? 'list-disc pl-5' : 'list-decimal pl-5'}>
            {b.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
        // biome-ignore-end lint/suspicious/noArrayIndexKey: blocks of one text never reorder.
      })}
    </div>
  );
}
