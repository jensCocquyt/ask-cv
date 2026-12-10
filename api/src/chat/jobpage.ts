import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

// Reads a job description from a link the visitor pasted. The server fetches a URL that a visitor chose,
// so the fetch must never reach Azure's internal addresses or a private network (SSRF):
// - https on port 443 only, no credentials in the URL;
// - every address the host resolves to is checked, at connect time, so a DNS answer can't change after the check;
// - redirects are followed by hand, at most three, each checked again;
// - 5 seconds, 1 MB, HTML only.

const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
/** The most text a job page gives, the same room as a vacancy pasted into the question. */
export const MAX_JOB_TEXT = 12_000;
/** Less than this is no job description: a loading screen, a cookie wall, an empty posting. */
const MIN_JOB_TEXT = 200;

/** Sites that refuse to serve a job page to a server. The reply says so and asks for the main requirements. */
const BLOCKED_SITES = [/(^|\.)linkedin\.com$/, /(^|\.)indeed\.[a-z.]+$/, /(^|\.)glassdoor\.[a-z.]+$/];

// LinkedIn shows a login wall to servers, but serves each job's public posting to logged-out visitors at a fixed
// guest address. A link to a LinkedIn job is read from there; any other LinkedIn page stays refused.
const LINKEDIN = /(^|\.)linkedin\.com$/;
const LINKEDIN_GUEST = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/';

/** The guest address of a LinkedIn job link (/jobs/view/<id>, /jobs/view/<title>-<id>, ?currentJobId=<id>), or null. */
export function linkedInGuestUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !LINKEDIN.test(url.hostname.replace(/\.$/, '').toLowerCase())) return null;
  const fromPath = /^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d{5,15})\/?$/.exec(url.pathname)?.[1];
  const fromQuery = url.pathname.startsWith('/jobs/') ? url.searchParams.get('currentJobId') : null;
  const id = fromPath ?? fromQuery;
  return id && /^\d{5,15}$/.test(id) ? LINKEDIN_GUEST + id : null;
}

/** True only for the exact guest address of one job: no other path, no query. */
function isLinkedInGuest(url: URL): boolean {
  return url.hostname === 'www.linkedin.com' && /^\/jobs-guest\/jobs\/api\/jobPosting\/\d{5,15}$/.test(url.pathname) && !url.search && !url.hash;
}

const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, including the cloud metadata service
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3], // multicast and reserved
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv4');
}
PRIVATE.addAddress('168.63.129.16', 'ipv4'); // Azure's platform endpoint
for (const [net, prefix] of [
  ['::', 96], // unspecified and IPv4-compatible (::7f00:1)
  ['::1', 128],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
  ['64:ff9b::', 96], // NAT64
  ['2002::', 16], // 6to4
  ['2001::', 32], // Teredo
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv6');
}

/** True for an address the server must never connect to. IPv4-mapped IPv6 is checked as IPv4. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  // The same in hex form: ::ffff:7f00:1 is 127.0.0.1.
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (hex) {
    const [high, low] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return isPrivateAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  const family = isIP(address);
  if (!family) return true;
  return PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export type JobPage = { ok: true; url: string; text: string } | { ok: false; reason: 'blocked_site' | 'not_allowed' | 'unreadable' };

/** Why a URL may not be fetched, or null when it may. */
export function refuseUrl(raw: string): JobPage | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'not_allowed' };
  }
  if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) return { ok: false, reason: 'not_allowed' };
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host)) return { ok: false, reason: 'not_allowed' };
  if (isLinkedInGuest(url)) return null;
  if (BLOCKED_SITES.some((site) => site.test(host))) return { ok: false, reason: 'blocked_site' };
  return null;
}

type LookupFn = typeof dnsLookup;

/** A DNS lookup that fails when any address of the host is private. Used at connect time, so the checked address is the one used. */
export function guardedLookup(resolve: LookupFn = dnsLookup): LookupFn {
  return ((hostname: string, options: object, callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void) => {
    resolve(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses as LookupAddress[];
      if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
        return callback(Object.assign(new Error(`${hostname} resolves to an address that is not allowed`), { code: 'EADDRNOTALLOWED' }), '', 0);
      }
      if ((options as { all?: boolean }).all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  }) as LookupFn;
}

interface Fetched {
  status: number;
  location?: string;
  contentType: string;
  body: string;
}

export type Get = (url: URL, signal: AbortSignal) => Promise<Fetched>;

/** One GET over https with the guarded lookup, no redirects, at most MAX_BYTES of body. */
export const httpsGet: Get = (url, signal) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup(),
        signal,
        headers: { 'user-agent': 'ask-cv job page reader', accept: 'text/html,application/xhtml+xml' },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, location: res.headers.location, contentType, body: '' });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) return req.destroy(new Error('The page is larger than 1 MB.'));
          chunks.push(chunk);
        });
        res.on('end', () => resolve({ status, contentType, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });

/** Fetches a job page and returns its job description as plain text. Never throws. */
export async function fetchJobText(raw: string, { get = httpsGet, signal }: { get?: Get; signal?: AbortSignal } = {}): Promise<JobPage> {
  const deadline = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);
  let url = raw;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      url = linkedInGuestUrl(url) ?? url;
      const refused = refuseUrl(url);
      if (refused) return refused;
      const res = await get(new URL(url), deadline);
      if (res.location && res.status >= 300 && res.status < 400) {
        url = new URL(res.location, url).toString();
        continue;
      }
      if (res.status !== 200 || !/^(text\/html|application\/xhtml\+xml)\b/i.test(res.contentType)) return { ok: false, reason: 'unreadable' };
      const text = isLinkedInGuest(new URL(url)) ? linkedInText(res.body) : jobText(res.body);
      // Normalised, so the URL is percent-encoded: no quote or bracket in it.
      return text ? { ok: true, url: new URL(url).toString(), text } : { ok: false, reason: 'unreadable' };
    }
  } catch {
    // Timeouts, DNS failures, refused addresses, oversized pages: all the same to the visitor.
  }
  return { ok: false, reason: 'unreadable' };
}

/** The job description in a page: a JobPosting's JSON-LD when the page has one, else the page's main text. */
export function jobText(html: string): string {
  const posting = jobPosting(html);
  // A posting with little text (an empty description) gives way to the page's own text.
  const text = posting && posting.length >= MIN_JOB_TEXT ? posting : pageText(html);
  return text.length >= MIN_JOB_TEXT ? text.slice(0, MAX_JOB_TEXT) : '';
}

/**
 * The page's <main> or <article> text. When that is only a teaser (Jobat's first <article> is a small card above
 * the vacancy), the body's text from the page title on: what comes before the <h1> is search filters and menus.
 * Without an <h1> the short text stays, and the page counts as unreadable.
 */
function pageText(html: string): string {
  const main = htmlToText(mainHtml(html));
  if (main.length >= MIN_JOB_TEXT) return main;
  // Only when it can cut at the title: without one, the body is menus and footers as much as a vacancy.
  const title = headingText(html);
  if (!title) return main;
  const body = htmlToText(bodyHtml(html));
  const at = body.indexOf(title);
  return at >= 0 ? body.slice(at) : main;
}

/** The text of the first <h1>, or '' when there is none. */
function headingText(html: string): string {
  const start = find(html, '<h1', 0);
  const end = start < 0 ? -1 : find(html, '</h1', start);
  return end < 0 ? '' : htmlToText(html.slice(start, end));
}

/** The posting in LinkedIn's guest job page: title, company, place and description, without its buttons and lists of other jobs. */
export function linkedInText(html: string): string {
  const parts = [
    elementText(html, 'top-card-layout__title'),
    elementText(html, 'topcard__org-name-link'),
    elementText(html, 'topcard__flavor--bullet'),
    elementText(html, 'show-more-less-html__markup'),
  ].filter(Boolean);
  const text = parts.join('\n\n');
  return text.length >= MIN_JOB_TEXT ? text.slice(0, MAX_JOB_TEXT) : '';
}

/** The text of the first element whose class list has this class, nested elements of the same tag included. */
function elementText(html: string, className: string): string {
  const at = find(html, className, 0);
  if (at < 0) return '';
  const start = html.lastIndexOf('<', at);
  const tag = /^<([a-z][a-z0-9]*)/i.exec(html.slice(start, start + 16))?.[1]?.toLowerCase();
  const open = html.indexOf('>', at);
  if (!tag || open < 0) return '';
  // Forward only: count this tag's openings and closings until the one that closes the element. Each search
  // result is kept until it is passed, so the page is scanned at most twice.
  let depth = 1;
  let i = open + 1;
  let next = find(html, `<${tag}`, i);
  let close = find(html, `</${tag}`, i);
  while (depth > 0) {
    if (close < 0) return htmlToText(html.slice(open + 1));
    if (next >= 0 && next < close) {
      if (/[\s>]/.test(html[next + tag.length + 1] ?? '')) depth++;
      i = next + tag.length + 1;
      next = find(html, `<${tag}`, i);
    } else {
      depth--;
      i = close + tag.length + 2;
      close = find(html, `</${tag}`, i);
    }
  }
  return htmlToText(html.slice(open + 1, i - tag.length - 2));
}

// The parsing below runs on a page a visitor chose, so it only scans forward: no regular expression that can
// backtrack over the page, which would let a crafted page hold the server for seconds.

/** A case-insensitive search for a literal from a position on. */
function find(html: string, literal: string, from: number): number {
  const re = new RegExp(literal.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'gi');
  re.lastIndex = from;
  return re.exec(html)?.index ?? -1;
}

function jobPosting(html: string): string | null {
  for (let at = find(html, '<script', 0); at >= 0; ) {
    const open = html.indexOf('>', at);
    if (open < 0) break;
    const close = find(html, '</script', open);
    if (close < 0) break;
    const attributes = html.slice(at, open);
    at = find(html, '<script', close);
    if (!/type=["']?application\/ld\+json/i.test(attributes)) continue;
    let data: unknown;
    try {
      data = JSON.parse(html.slice(open + 1, close));
    } catch {
      continue;
    }
    const found = findPosting(data);
    if (found) {
      const parts = [found.title, found.hiringOrganization?.name, found.description].filter((p): p is string => typeof p === 'string');
      return htmlToText(parts.join('\n\n'));
    }
  }
  return null;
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

/** The <main> or <article> of a page when it has one, else its <body>. */
function mainHtml(html: string): string {
  for (const name of ['main', 'article']) {
    const start = html.search(new RegExp(`<${name}\\b`, 'i'));
    const end = start < 0 ? -1 : find(html, `</${name}>`, start);
    if (end >= 0) return html.slice(start, end);
  }
  return bodyHtml(html);
}

function bodyHtml(html: string): string {
  const body = html.search(/<body\b/i);
  return body < 0 ? html : html.slice(body);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Elements whose content is never text. */
// Not <form> or <header>: some job sites wrap the whole page in a form, or the job title in an <article>'s header.
const SKIPPED = new Set(['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'aside', 'iframe', 'template']);
/** Elements that end a line. */
const BLOCKS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'section', 'ul', 'ol']);

/** Plain text from HTML: no scripts, styles or navigation; block elements become line breaks. */
export function htmlToText(html: string): string {
  const out: string[] = [];
  // Elements with no closing tag after some point: searching again would scan the rest of the page each time.
  const unclosed = new Set<string>();
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open < 0) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    // A '<' that starts no tag ("less than 5 years") is text.
    if (!/[a-z/!?]/i.test(html[open + 1] ?? '')) {
      out.push('<');
      i = open + 1;
      continue;
    }
    const close = html.indexOf('>', open + 1);
    if (close < 0) break;
    i = close + 1;
    const [, slash, tag = ''] = /^(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open + 1, Math.min(close, open + 16))) ?? [];
    const name = tag.toLowerCase();
    if (!slash && SKIPPED.has(name) && !unclosed.has(name)) {
      const end = find(html, `</${name}`, i);
      const after = end < 0 ? -1 : html.indexOf('>', end);
      if (after < 0) unclosed.add(name);
      else i = after + 1;
      out.push(' ');
      continue;
    }
    out.push(name === 'br' || (slash && BLOCKS.has(name)) ? '\n' : name === 'li' ? '\n- ' : ' ');
  }
  return out
    .join('')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,8});/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_SIZE = 100;

/** fetchJobText with a day's memory per instance, so a follow-up about the same link doesn't fetch it again. Only readable pages are kept. */
export function cachedJobText(fetchPage: typeof fetchJobText = fetchJobText) {
  const cache = new Map<string, { at: number; page: JobPage }>();
  return async (url: string, signal?: AbortSignal): Promise<JobPage> => {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < DAY_MS) return hit.page;
    const page = await fetchPage(url, { signal });
    if (page.ok) {
      cache.delete(url);
      cache.set(url, { at: Date.now(), page });
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    }
    return page;
  };
}
