import { Parser, type Handler } from 'htmlparser2';

// The job description in a page a visitor linked to. htmlparser2 reads a page in one forward pass, with no regular
// expression that can backtrack, so a crafted page can't hold the server. Its cost grows with nesting depth, so a page
// is read only down to MAX_DEPTH.

/** The most text a job page gives, the same room as a vacancy pasted into the question. */
export const MAX_JOB_TEXT = 12_000;
/** Less than this is no job description: a loading screen, a cookie wall, an empty posting. */
const MIN_JOB_TEXT = 200;

/** Far deeper than any real page. Past it the parser slows down quadratically, so reading stops there. */
const MAX_DEPTH = 500;

/** Elements whose content is never text. */
// Not <form> or <header>: some job sites wrap the whole page in a form, or the job title in an <article>'s header.
const SKIPPED = new Set(['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'aside', 'iframe', 'template']);
/** Elements that end a line. */
const BLOCKS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'section', 'ul', 'ol']);

/** The job description in a page: a JobPosting's JSON-LD when the page has one, else the page's main text. */
export function jobText(html: string): string {
  const posting = jobPosting(html);
  // A posting with little text (an empty description) gives way to the page's own text.
  const text = posting.length >= MIN_JOB_TEXT ? posting : pageText(html);
  return text.length >= MIN_JOB_TEXT ? text.slice(0, MAX_JOB_TEXT) : '';
}

/** The posting in LinkedIn's guest job page: title, company, place and description, without its buttons and lists of other jobs. */
export function linkedInText(html: string): string {
  const classes = ['top-card-layout__title', 'topcard__org-name-link', 'topcard__flavor--bullet', 'show-more-less-html__markup'];
  const text = classes
    .map((name) => htmlToText(elementHtml(html, (_, attribs) => (attribs.class ?? '').split(/\s+/).includes(name))))
    .filter(Boolean)
    .join('\n\n');
  return text.length >= MIN_JOB_TEXT ? text.slice(0, MAX_JOB_TEXT) : '';
}

/**
 * The page's <main> or <article> text. When that is only a teaser (Jobat's first <article> is a small card above
 * the vacancy), the body's text from the page title on: what comes before the <h1> is search filters and menus.
 * Without an <h1> the short text stays, and the page counts as unreadable.
 */
function pageText(html: string): string {
  const body = elementHtml(html, (name) => name === 'body') || html;
  const main = htmlToText(elementHtml(html, (name) => name === 'main') || elementHtml(html, (name) => name === 'article') || body);
  if (main.length >= MIN_JOB_TEXT) return main;
  // Only when it can cut at the title: without one, the body is menus and footers as much as a vacancy.
  const title = htmlToText(elementHtml(html, (name) => name === 'h1'));
  if (!title) return main;
  const text = htmlToText(body);
  const at = text.indexOf(title);
  return at >= 0 ? text.slice(at) : main;
}

/** Title, company and description of the first JobPosting in the page's JSON-LD, or '' when it has none. */
function jobPosting(html: string): string {
  for (const json of jsonLdScripts(html)) {
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch {
      continue;
    }
    const found = findPosting(data);
    if (found) {
      const parts = [found.title, found.hiringOrganization?.name, found.description].filter((p): p is string => typeof p === 'string');
      return htmlToText(parts.join('\n\n'));
    }
  }
  return '';
}

interface Posting {
  '@type'?: unknown;
  title?: unknown;
  description?: unknown;
  hiringOrganization?: { name?: unknown };
}

function findPosting(data: unknown, depth = 0): Posting | null {
  if (!data || typeof data !== 'object' || depth > 4) return null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findPosting(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const node = data as Posting & { '@graph'?: unknown };
  const type = node['@type'];
  if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) return node;
  return findPosting(node['@graph'], depth + 1);
}

/** The contents of the page's <script type="application/ld+json"> elements. */
function jsonLdScripts(html: string): string[] {
  const scripts: string[] = [];
  let current: string | null = null;
  parse(html, {
    onopentag(name, attribs) {
      if (name === 'script' && /^application\/ld\+json\b/i.test(attribs.type ?? '')) current = '';
    },
    ontext(text) {
      if (current !== null) current += text;
    },
    onclosetag(name) {
      if (name !== 'script' || current === null) return;
      scripts.push(current);
      current = null;
    },
  });
  return scripts;
}

/** The source of the first element that matches, or '' when there is none. One that is never closed runs to the end. */
function elementHtml(html: string, matches: (name: string, attribs: Record<string, string>) => boolean): string {
  let start = -1;
  let end = -1;
  let depth = 0;
  let parser: Parser;
  parse(html, {
    onparserinit(p) {
      parser = p;
    },
    onopentag(name, attribs) {
      if (end >= 0) return;
      if (start >= 0) depth++;
      else if (matches(name, attribs)) [start, depth] = [parser.startIndex, 1];
    },
    onclosetag(_, implied) {
      if (start < 0 || end >= 0 || --depth > 0) return;
      end = implied ? parser.startIndex : parser.endIndex + 1;
    },
  });
  return start < 0 ? '' : html.slice(start, end < 0 ? html.length : end);
}

/**
 * Plain text from HTML: no scripts, styles or navigation; block elements become line breaks. A skipped element
 * that is never closed keeps its text, so one stray <aside> doesn't hide the rest of the page.
 */
export function htmlToText(html: string): string {
  const out: string[] = [];
  // Where the output of each open skipped element starts: cut back to there when it closes.
  const skipped: number[] = [];
  parse(html, {
    onopentag(name) {
      if (SKIPPED.has(name)) skipped.push(out.length);
      out.push(name === 'br' ? '\n' : name === 'li' ? '\n- ' : ' ');
    },
    ontext(text) {
      out.push(text);
    },
    onclosetag(name, implied) {
      if (SKIPPED.has(name)) {
        const start = skipped.pop()!;
        if (!implied) out.length = start;
      }
      out.push(BLOCKS.has(name) ? '\n' : ' ');
    },
  });
  return out
    .join('')
    .replace(/[ \t\f\v\r\u00a0]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
}

/** Runs the handler over the page, down to MAX_DEPTH: a deeper page is read up to there. */
function parse(html: string, handler: Partial<Handler>) {
  let depth = 0;
  const parser = new Parser({
    ...handler,
    onopentag(name, attribs, implied) {
      if (++depth > MAX_DEPTH) return parser.pause();
      handler.onopentag?.(name, attribs, implied);
    },
    onclosetag(name, implied) {
      depth--;
      handler.onclosetag?.(name, implied);
    },
  });
  parser.end(html);
}
