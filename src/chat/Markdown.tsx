import type { ReactNode } from 'react';
import { guessLanguage, type Lang } from '@api/chat/language';
import { LINKS, LINK_TEXT } from './copy';

// The markdown the model may use: paragraphs, "- " or "1. " lists, **bold** and the links in copy.ts. The rest stays text.

type Block = { kind: 'p' | 'ul' | 'ol'; lines: string[] };

const BULLET = /^\s*[-*]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

function kindOf(line: string): Block['kind'] {
  if (BULLET.test(line)) return 'ul';
  if (NUMBER.test(line)) return 'ol';
  return 'p';
}

function blocks(text: string): Block[] {
  const out: Block[] = [];
  let open: Block | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      open = null;
      continue;
    }
    const kind = kindOf(line);
    if (!open || open.kind !== kind) {
      open = { kind, lines: [] };
      out.push(open);
    }
    open.lines.push(kind === 'p' ? line.trim() : line.replace(kind === 'ul' ? BULLET : NUMBER, ''));
  }
  return out;
}

// Only these URLs become links, always with copy.ts's label: a pasted vacancy can't steer a link's target or text.
// Longest first, so a profile URL doesn't take the start of a repo URL; the trailing slash is optional.
const bare = (url: string) => url.replace(/\/$/, '');
const ALLOWED = `(?:${[...LINKS]
  .sort((a, b) => b.length - a.length)
  .map((u) => `${bare(u).replace(/[.]/g, '\\.')}/?`)
  .join('|')})`;
const LINK = new RegExp(`\\[([^\\[\\]\\n]{1,40})\\]\\((${ALLOWED})\\)|(${ALLOWED})(?![\\w/-]|\\.\\w)`, 'g');

/** An unclosed ** while the answer streams shows as text. */
function inline(text: string, lang: Lang): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .flatMap((part, i) =>
      part.length > 4 && part.startsWith('**') && part.endsWith('**') ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        withLinks(part, lang, i)
      ),
    );
}

function withLinks(text: string, lang: Lang, key: number): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const link of text.matchAll(LINK)) {
    if (link.index > from) out.push(text.slice(from, link.index));
    from = link.index + link[0].length;
    const written = link[2] ?? link[3];
    const href = LINKS.find((u) => bare(u) === bare(written));
    if (!href) continue;
    out.push(
      <a key={`${key}.${link.index}`} href={href} target="_blank" rel="noopener noreferrer">
        {LINK_TEXT[lang][href]} <span className="visually-hidden">(opens in a new tab)</span>
      </a>,
    );
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lang = guessLanguage([text]);
  return blocks(text).map((b, i) => {
    if (b.kind === 'p') return <p key={i}>{inline(b.lines.join(' '), lang)}</p>;
    const items = b.lines.map((line, j) => <li key={j}>{inline(line, lang)}</li>);
    return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
  });
}
