import type { ReactNode } from 'react';

// The small markdown subset the answer model may use: paragraphs, "- " or "1. " lists, **bold** and bare links to Jens's GitHub.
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

// Only Jens's own GitHub becomes a link, so a pasted vacancy can't make the model link elsewhere.
const LINK = /(https:\/\/github\.com\/jensCocquyt\/[\w./-]*[\w/])/;

/** **bold** to <strong>, Jens's GitHub URLs to links. An unclosed ** while the answer is still being written shows as text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).flatMap((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return part.split(LINK).map((bit, j) =>
      j % 2 ? <a key={`${i}.${j}`} href={bit} target="_blank" rel="noopener noreferrer">{bit}</a> : bit,
    );
  });
}

export function Markdown({ text }: { text: string }) {
  return blocks(text).map((b, i) => {
    if (b.kind === 'p') return <p key={i}>{inline(b.lines.join(' '))}</p>;
    const items = b.lines.map((line, j) => <li key={j}>{inline(line)}</li>);
    return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
  });
}
