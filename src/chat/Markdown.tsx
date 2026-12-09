import type { ReactNode } from 'react';
import { LINKS, LINK_TEXT } from './copy';

// The small markdown subset the answer model may use: paragraphs, "- " or "1. " lists, **bold** and the links in copy.ts LINKS,
// bare or as [label](URL).
// Everything else stays text. React escapes it, so the model's text can never become HTML.

type Block = { kind: 'p' | 'ul' | 'ol'; lines: string[] };

const BULLET = /^\s*[-*]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

function kindOf(line: string): Block['kind'] {
  if (BULLET.test(line)) return 'ul';
  if (NUMBER.test(line)) return 'ol';
  return 'p';
}

/** Groups lines into paragraphs and lists. A blank line ends a block; a paragraph keeps its line breaks as spaces. */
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

// Only these exact URLs become links, so a pasted vacancy can't make the model link anywhere else. The model writes
// [label](URL), with the label in the answer's language; a bare URL gets its English label from copy.ts.
const ALLOWED = `(?:${LINKS.map((u) => u.replace(/[.]/g, '\\.')).join('|')})`;
const LINK = new RegExp(`\\[([^\\[\\]\\n]{1,40})\\]\\((${ALLOWED})\\)|(${ALLOWED})(?![\\w/-]|\\.\\w)`);
// A label that looks like an address could pass a link off as going elsewhere: it gets the fixed label.
const ADDRESS = /:\/\/|www\.|\.(com|net|org|be|dev|io)\b/i;

/** **bold** to <strong>, the allowed URLs to links. An unclosed ** while the answer is still being written shows as text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).flatMap((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    // split() gives text, then the three groups of each link: label, labelled URL, bare URL.
    const bits = part.split(LINK);
    const out: ReactNode[] = [];
    for (let j = 0; j < bits.length; j += 4) {
      if (bits[j]) out.push(bits[j]);
      const href = bits[j + 2] ?? bits[j + 3];
      if (!href) continue;
      out.push(
        <a key={`${i}.${j}`} href={href} target="_blank" rel="noopener noreferrer">
          {bits[j + 1] && !ADDRESS.test(bits[j + 1]) ? bits[j + 1] : LINK_TEXT[href]}
          {' '}<span className="visually-hidden">(opens in a new tab)</span>
        </a>,
      );
    }
    return out;
  });
}

export function Markdown({ text }: { text: string }) {
  return blocks(text).map((b, i) => {
    if (b.kind === 'p') return <p key={i}>{inline(b.lines.join(' '))}</p>;
    const items = b.lines.map((line, j) => <li key={j}>{inline(line)}</li>);
    return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
  });
}
