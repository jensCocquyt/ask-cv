import type { LookupAddress } from 'node:dns';
import { describe, expect, it, vi } from 'vitest';
import { cachedJobText, fetchJobText, guardedLookup, htmlToText, httpsGet, isPrivateAddress, jobText, refuseUrl, type Get } from './jobpage';

const description = 'We build real-time dashboards with React and .NET. You have five years of experience with C# and Azure. '.repeat(3);
const posting = (extra = '') =>
  `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [{ '@type': 'Organization', name: 'Acme' }, { '@type': 'JobPosting', title: 'Senior developer', hiringOrganization: { name: 'Acme' }, description: `<p>${description}</p><ul><li>React</li><li>Azure</li></ul>` }],
  })}</script></head><body><nav>Jobs Home</nav>${extra}<main><p>Other text</p></main></body></html>`;

describe('isPrivateAddress', () => {
  it('refuses private, loopback, link-local, metadata and mapped addresses', () => {
    for (const a of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '168.63.129.16', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '2002:a00:1::1', '2001::1', '::ffff:7f00:1', '::ffff:a00:1', '::7f00:1', 'not-an-ip']) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
  });

  it('allows public addresses', () => {
    for (const a of ['93.184.216.34', '20.50.1.1', '2606:4700::1111', '::ffff:5db8:d822']) expect(isPrivateAddress(a), a).toBe(false);
  });
});

describe('refuseUrl', () => {
  it('allows a plain https link', () => expect(refuseUrl('https://jobs.example.com/123')).toBeNull());

  it('refuses other schemes, ports, credentials and IP literals', () => {
    for (const url of ['http://jobs.example.com/', 'https://jobs.example.com:8443/', 'https://u:p@jobs.example.com/', 'https://10.0.0.1/', 'https://[::1]/', 'file:///etc/passwd', 'nonsense']) {
      expect(refuseUrl(url), url).toEqual({ ok: false, reason: 'not_allowed' });
    }
  });

  it('names the sites that refuse servers', () => {
    expect(refuseUrl('https://www.linkedin.com/jobs/view/1')).toEqual({ ok: false, reason: 'blocked_site' });
    expect(refuseUrl('https://be.indeed.com/viewjob?jk=1')).toEqual({ ok: false, reason: 'blocked_site' });
    expect(refuseUrl('https://www.linkedin.com./jobs/view/1')).toEqual({ ok: false, reason: 'blocked_site' });
  });
});

describe('guardedLookup', () => {
  const resolver = (addresses: LookupAddress[]) =>
    ((_host: string, _options: object, callback: (err: Error | null, addresses: LookupAddress[]) => void) => callback(null, addresses)) as never;

  function look(addresses: LookupAddress[], all = false) {
    return new Promise<{ err: Error | null; address: unknown }>((resolve) =>
      guardedLookup(resolver(addresses))('jobs.example.com', { all }, (err: Error | null, address: unknown) => resolve({ err, address })),
    );
  }

  it('passes a host whose addresses are all public', async () => {
    expect((await look([{ address: '93.184.216.34', family: 4 }])).address).toBe('93.184.216.34');
    expect((await look([{ address: '93.184.216.34', family: 4 }], true)).address).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('fails a host with any private address', async () => {
    const { err } = await look([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]);
    expect(err?.message).toContain('not allowed');
  });

  it('stops a real request to a host that resolves to loopback', async () => {
    await expect(httpsGet(new URL('https://localhost/'), AbortSignal.timeout(2000))).rejects.toThrow(/not allowed/);
    expect(await fetchJobText('https://localhost/')).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('fetchJobText', () => {
  const page = (body: string, contentType = 'text/html; charset=utf-8') => ({ status: 200, contentType, body });

  it('reads the JobPosting from a page', async () => {
    const get = vi.fn<Get>(async () => page(posting()));
    const out = await fetchJobText('https://jobs.example.com/1', { get });
    expect(out.ok && out.text).toContain('Senior developer');
    expect(out.ok && out.text).toContain('- React');
    expect(out.ok && out.text).not.toContain('Jobs Home');
  });

  it('gives the page URL percent-encoded', async () => {
    const get = vi.fn<Get>(async (url) => (url.pathname === '/final' ? page(posting()) : { status: 302, location: '/final?x="><job', contentType: '', body: '' }));
    const out = await fetchJobText('https://jobs.example.com/a', { get });
    expect(out.ok && out.url).toBe('https://jobs.example.com/final?x=%22%3E%3Cjob');
  });

  it('follows up to three redirects, each checked again', async () => {
    const get = vi.fn<Get>(async (url) =>
      url.pathname === '/final' ? page(posting()) : { status: 302, location: url.pathname === '/a' ? '/b' : '/final', contentType: '', body: '' },
    );
    expect((await fetchJobText('https://jobs.example.com/a', { get })).ok).toBe(true);
    expect(get.mock.calls.map(([url]) => url.pathname)).toEqual(['/a', '/b', '/final']);

    const toHttp = vi.fn<Get>(async () => ({ status: 301, location: 'http://jobs.example.com/', contentType: '', body: '' }));
    expect(await fetchJobText('https://jobs.example.com/', { get: toHttp })).toEqual({ ok: false, reason: 'not_allowed' });

    const loop = vi.fn<Get>(async () => ({ status: 302, location: '/again', contentType: '', body: '' }));
    expect(await fetchJobText('https://jobs.example.com/', { get: loop })).toEqual({ ok: false, reason: 'unreadable' });
    expect(loop).toHaveBeenCalledTimes(4);
  });

  it('gives "unreadable" for errors, other content types and pages without text', async () => {
    expect(await fetchJobText('https://jobs.example.com/', { get: async () => page('{}', 'application/json') })).toEqual({ ok: false, reason: 'unreadable' });
    expect(await fetchJobText('https://jobs.example.com/', { get: async () => ({ ...page(posting()), status: 404 }) })).toEqual({ ok: false, reason: 'unreadable' });
    expect(await fetchJobText('https://jobs.example.com/', { get: async () => page('<body>Loading…</body>') })).toEqual({ ok: false, reason: 'unreadable' });
    expect(await fetchJobText('https://jobs.example.com/', { get: async () => { throw new Error('ETIMEDOUT'); } })).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('jobText', () => {
  it('falls back to the main text without scripts or navigation', () => {
    const html = `<body><nav>Menu</nav><script>alert(1)</script><main><h1>Developer</h1><p>${description}</p></main><footer>Cookies</footer></body>`;
    const text = jobText(html);
    expect(text).toContain('Developer\nWe build');
    expect(text).not.toMatch(/Menu|alert|Cookies/);
  });

  it('takes the main text when the JobPosting has almost none', () => {
    const html = `<head><script type="application/ld+json">{"@type":"JobPosting","title":"Developer","description":""}</script></head><body><main><p>${description}</p></main></body>`;
    expect(jobText(html)).toContain('We build real-time dashboards');
  });

  it('caps the text', () => expect(jobText(`<main>${'word '.repeat(5000)}</main>`).length).toBe(12_000));

  it('reads a hostile page in linear time', () => {
    const size = 1_000_000;
    for (const piece of ['<nav ', '<nav>', '<!--', '<', '<script', '<main>', '&aaaaaaa', '<li>']) {
      const html = `<body>${piece.repeat(size / piece.length)}`;
      const started = performance.now();
      jobText(html);
      expect(performance.now() - started, piece).toBeLessThan(1000);
    }
  });

  it('keeps the text after an element that is never closed', () => {
    expect(htmlToText('<p>One</p><aside><p>Two</p>')).toBe('One\nTwo');
    expect(htmlToText('<nav>Menu</nav><p>Text</p><nav>Jobs')).toBe('Text\nJobs');
  });

  it('keeps the text of a page wrapped in a form, and an article header', () => {
    expect(jobText(`<body><form><article><header><h1>Developer</h1></header><p>${description}</p></article></form></body>`)).toMatch(/^Developer\nWe build/);
  });

  it("keeps a '<' that starts no tag", () => {
    expect(htmlToText('<p>Experience < 5 years, C# <-> Java</p>')).toBe('Experience < 5 years, C# <-> Java');
  });

  it('decodes entities', () => expect(htmlToText('R&amp;D &lt;3 caf&#233; &#x1F600;')).toBe('R&D <3 café 😀'));
});

describe('cachedJobText', () => {
  it('fetches a readable page once a day, and retries an unreadable one', async () => {
    const fetchPage = vi.fn(async (url: string) => (url.endsWith('ok') ? { ok: true as const, url, text: 'x' } : { ok: false as const, reason: 'unreadable' as const }));
    const read = cachedJobText(fetchPage);
    await read('https://a.example/ok');
    await read('https://a.example/ok');
    await read('https://a.example/bad');
    await read('https://a.example/bad');
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual(['https://a.example/ok', 'https://a.example/bad', 'https://a.example/bad']);
  });
});
