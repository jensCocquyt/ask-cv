import type { LookupAddress } from 'node:dns';
import { describe, expect, it, vi } from 'vitest';
import { cachedJobText, fetchJobText, guardedLookup, htmlToText, httpsGet, isPrivateAddress, jobText, linkedInGuestUrl, linkedInText, refuseUrl, type Get } from './jobpage';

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
    expect(refuseUrl('https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622')).toBeNull();
    expect(refuseUrl('https://evil.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622')).toEqual({ ok: false, reason: 'blocked_site' });
    expect(refuseUrl('https://WWW.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622')).toBeNull();
    for (const other of ['jobPosting/4471123622/more', 'jobPosting/abc', 'jobPosting/4471123622?x=1', 'jobPosting/4471123622#top']) {
      expect(refuseUrl(`https://www.linkedin.com/jobs-guest/jobs/api/${other}`)).toEqual({ ok: false, reason: 'blocked_site' });
    }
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

  it('reads past a teaser <article> from the page title on (Jobat)', () => {
    const html = `<body><div>Filters: Gent, .NET, Fulltime</div><article>Get jobs like this by email</article><div id="jobdetail"><h1>.NET Developer</h1><p>${description}</p></div><div>Other jobs</div></body>`;
    const text = jobText(html);
    expect(text).toMatch(/^\.NET Developer\nWe build/);
    expect(text).not.toContain('Filters');
  });

  it('stays unreadable when a teaser <article> has no title to cut at', () => {
    const html = `<body><div>Filters: Gent, .NET, Fulltime</div><article>Get jobs like this by email</article><div>${description}</div></body>`;
    expect(jobText(html)).toBe('');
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

describe('LinkedIn job links', () => {
  const guest = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622';

  it('maps a job link to its guest page', () => {
    for (const link of [
      'https://www.linkedin.com/jobs/view/4471123622/',
      'https://www.linkedin.com/jobs/view/4471123622?trk=public_jobs',
      'https://be.linkedin.com/jobs/view/senior-full-stack-developer-at-acme-4471123622',
      'https://www.linkedin.com/comm/jobs/view/4471123622',
      'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4471123622',
      'https://www.linkedin.com/jobs/search/?keywords=react&currentJobId=4471123622',
    ]) {
      expect(linkedInGuestUrl(link)).toBe(guest);
    }
  });

  it('leaves other links alone', () => {
    for (const link of [
      'https://www.linkedin.com/in/someone',
      'https://www.linkedin.com/feed/?currentJobId=4471123622',
      'https://www.linkedin.com/jobs/view/abc',
      'http://www.linkedin.com/jobs/view/4471123622',
      'https://linkedin.com.evil.example/jobs/view/4471123622',
      'https://jobs.example.com/jobs/view/4471123622',
    ]) {
      expect(linkedInGuestUrl(link)).toBeNull();
    }
  });

  it('reads the posting from the guest page, without its buttons and other jobs', async () => {
    const get = vi.fn<Get>(async () => ({ status: 200, contentType: 'text/html; charset=utf-8', body: linkedInPage() }));
    const out = await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get });
    expect(get.mock.calls.map(([url]) => url.toString())).toEqual([guest]);
    expect(out.ok && out.text).toBe(
      'Senior Full Stack Developer\n\nAcme\n\nGhent, Flanders, Belgium\n\nWe build a real-time monitoring platform for industrial machines with a small team that works directly with the client.\nWhat you bring\n- Five years of TypeScript and React\n- Azure',
    );
    expect(out.ok && out.url).toBe(guest);
  });

  it("gives 'unreadable' when LinkedIn refuses, and 'blocked_site' when it redirects to a login", async () => {
    const refused = vi.fn<Get>(async () => ({ status: 999, contentType: 'text/html', body: '' }));
    expect(await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get: refused })).toEqual({ ok: false, reason: 'unreadable' });
    const login = vi.fn<Get>(async () => ({ status: 302, location: 'https://www.linkedin.com/authwall?trk=x', contentType: '', body: '' }));
    expect(await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get: login })).toEqual({ ok: false, reason: 'blocked_site' });
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('still refuses other LinkedIn pages', async () => {
    const get = vi.fn<Get>();
    expect(await fetchJobText('https://www.linkedin.com/in/someone', { get })).toEqual({ ok: false, reason: 'blocked_site' });
    expect(get).not.toHaveBeenCalled();
  });

  it('reads a hostile guest page in linear time', () => {
    const start = performance.now();
    linkedInText(`<div class="show-more-less-html__markup">${'<div>'.repeat(100_000)}</div>`);
    linkedInText(`<div class="show-more-less-html__markup">${'</div>'.repeat(100_000)}`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

function linkedInPage(): string {
  return `<section class="top-card-layout container-lined overflow-hidden babybear:rounded-[0px]">
  <div class="top-card-layout__entity-info">
    <h2 class="top-card-layout__title font-sans text-lg">Senior Full Stack Developer</h2>
    <h4 class="top-card-layout__second-subline">
      <span class="topcard__flavor"><a class="topcard__org-name-link topcard__flavor--black-link" href="https://be.linkedin.com/company/acme">
        Acme
      </a></span>
      <span class="topcard__flavor topcard__flavor--bullet">Ghent, Flanders, Belgium</span>
    </h4>
    <button class="sign-up-modal__outlet">Apply</button>
  </div>
</section>
<section class="description">
  <div class="description__text description__text--rich">
    <div class="show-more-less-html__markup show-more-less-html__markup--clamp-after-5">
      <p>We build a real-time monitoring platform for <strong>industrial machines</strong> with a small team that works directly with the client.</p>
      <div><strong>What you bring</strong></div>
      <ul><li>Five years of TypeScript and React</li><li>Azure</li></ul>
    </div>
    <button class="show-more-less-html__button">Show more</button>
  </div>
  <ul class="description__job-criteria-list"><li>Seniority level Mid-Senior level</li></ul>
</section>
<section class="similar-jobs"><h2>Similar jobs</h2><ul><li>Other job at Other Co</li></ul></section>`;
}
