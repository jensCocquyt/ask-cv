import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { jobText, linkedInText } from './html';

// Fetches a job page from a link the visitor pasted (the text is taken out by html.ts). The server fetches a URL that a visitor chose,
// so the fetch must never reach Azure's internal addresses or a private network (SSRF):
// - https on port 443 only, no credentials in the URL;
// - every address the host resolves to is checked, at connect time, so a DNS answer can't change after the check;
// - redirects are followed by hand, at most three, each checked again;
// - 5 seconds, 1 MB, HTML only.

const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const RETRY_MS = 1000;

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
      let res = await get(new URL(url), deadline);
      // LinkedIn turns a server away now and then (429, or its own 999) and serves the same page a moment later.
      if (res.status === 429 || res.status === 999) {
        await sleep(RETRY_MS, undefined, { signal: deadline });
        res = await get(new URL(url), deadline);
      }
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
