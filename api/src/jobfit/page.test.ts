import { isIP } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  cachedJobText,
  fetchJobText,
  httpsGet,
  jobPageAgent,
  linkedInGuestUrl,
  refuseUrl,
  type Get,
} from './page';

const description =
  'We build real-time dashboards with React and .NET. You have five years of experience with C# and Azure. '.repeat(
    3,
  );
const posting = (extra = '') =>
  `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', name: 'Acme' },
      {
        '@type': 'JobPosting',
        title: 'Senior developer',
        hiringOrganization: { name: 'Acme' },
        description: `<p>${description}</p><ul><li>React</li><li>Azure</li></ul>`,
      },
    ],
  })}</script></head><body><nav>Jobs Home</nav>${extra}<main><p>Other text</p></main></body></html>`;

describe('refuseUrl', () => {
  it('allows a plain https link', () =>
    expect(refuseUrl('https://jobs.example.com/123')).toBeNull());

  it('refuses other schemes, ports, credentials and IP literals', () => {
    for (const url of [
      'http://jobs.example.com/',
      'https://jobs.example.com:8443/',
      'https://u:p@jobs.example.com/',
      'https://10.0.0.1/',
      'https://[::1]/',
      'file:///etc/passwd',
      'nonsense',
    ]) {
      expect(refuseUrl(url), url).toEqual({ ok: false, reason: 'not_allowed' });
    }
  });

  it('names the sites that refuse servers', () => {
    expect(refuseUrl('https://www.linkedin.com/jobs/view/1')).toEqual({
      ok: false,
      reason: 'blocked_site',
    });
    expect(
      refuseUrl('https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622'),
    ).toBeNull();
    expect(
      refuseUrl('https://evil.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622'),
    ).toEqual({ ok: false, reason: 'blocked_site' });
    expect(
      refuseUrl('https://WWW.linkedin.com/jobs-guest/jobs/api/jobPosting/4471123622'),
    ).toBeNull();
    for (const other of [
      'jobPosting/4471123622/more',
      'jobPosting/abc',
      'jobPosting/4471123622?x=1',
      'jobPosting/4471123622#top',
    ]) {
      expect(refuseUrl(`https://www.linkedin.com/jobs-guest/jobs/api/${other}`)).toEqual({
        ok: false,
        reason: 'blocked_site',
      });
    }
    expect(refuseUrl('https://be.indeed.com/viewjob?jk=1')).toEqual({
      ok: false,
      reason: 'blocked_site',
    });
    expect(refuseUrl('https://www.linkedin.com./jobs/view/1')).toEqual({
      ok: false,
      reason: 'blocked_site',
    });
  });
});

describe('jobPageAgent', () => {
  /** A fake DNS answer, given asynchronously like the real one. */
  function answer(...addresses: string[]) {
    return ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
      const list = addresses.map((address) => ({ address, family: isIP(address) }));
      setImmediate(() =>
        options.all ? callback(null, list) : callback(null, list[0].address, list[0].family),
      );
    }) as never;
  }

  /** The agent's verdict on one address, taken at the lookup: the socket is closed before it connects. */
  function check(address: string) {
    const socket = jobPageAgent.createConnection({
      host: 'jobs.example.com',
      port: 443,
      lookup: answer(address),
      autoSelectFamily: false,
    });
    return new Promise<string>((resolve) =>
      socket.once('lookup', (err: Error | null) => {
        socket.destroy();
        resolve(err ? err.message : 'allowed');
      }),
    );
  }

  it('refuses private, loopback, link-local, metadata, reserved and mapped addresses', async () => {
    for (const a of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '168.63.129.16',
      '172.20.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '198.18.0.1',
      '224.0.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      'ff02::1',
      '::ffff:10.0.0.1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::7f00:1',
      '64:ff9b::a00:1',
      '2002:a00:1::1',
      '2001::1',
    ]) {
      expect(await check(a), a).toMatch(/is not allowed/);
    }
  });

  it('allows public addresses', async () => {
    for (const a of ['93.184.216.34', '20.50.1.1']) expect(await check(a), a).toBe('allowed');
  });

  it('refuses a host when any of its addresses is private', async () => {
    // All addresses are looked up and checked, as Node does by default (autoSelectFamily).
    const socket = jobPageAgent.createConnection({
      host: 'jobs.example.com',
      port: 443,
      lookup: answer('93.184.216.34', '10.0.0.5'),
    });
    const err = await new Promise<Error>((resolve) => socket.once('error', resolve));
    expect(err.message).toMatch(/is not allowed/);
  });

  it('stops a real request to a host that resolves to loopback', async () => {
    await expect(
      httpsGet(new URL('https://localhost/'), AbortSignal.timeout(2000)),
    ).rejects.toThrow(/not allowed/);
    expect(await fetchJobText('https://localhost/')).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
  });
});

describe('fetchJobText', () => {
  const page = (body: string, contentType = 'text/html; charset=utf-8') => ({
    status: 200,
    contentType,
    body,
  });

  it('reads the JobPosting from a page', async () => {
    const get = vi.fn<Get>(async () => page(posting()));
    const out = await fetchJobText('https://jobs.example.com/1', { get });
    expect(out.ok && out.text).toContain('Senior developer');
    expect(out.ok && out.text).toContain('- React');
    expect(out.ok && out.text).not.toContain('Jobs Home');
  });

  it('gives the page URL percent-encoded', async () => {
    const get = vi.fn<Get>(async (url) =>
      url.pathname === '/final'
        ? page(posting())
        : { status: 302, location: '/final?x="><job', contentType: '', body: '' },
    );
    const out = await fetchJobText('https://jobs.example.com/a', { get });
    expect(out.ok && out.url).toBe('https://jobs.example.com/final?x=%22%3E%3Cjob');
  });

  it('follows up to three redirects, each checked again', async () => {
    const get = vi.fn<Get>(async (url) =>
      url.pathname === '/final'
        ? page(posting())
        : {
            status: 302,
            location: url.pathname === '/a' ? '/b' : '/final',
            contentType: '',
            body: '',
          },
    );
    expect((await fetchJobText('https://jobs.example.com/a', { get })).ok).toBe(true);
    expect(get.mock.calls.map(([url]) => url.pathname)).toEqual(['/a', '/b', '/final']);

    const toHttp = vi.fn<Get>(async () => ({
      status: 301,
      location: 'http://jobs.example.com/',
      contentType: '',
      body: '',
    }));
    expect(await fetchJobText('https://jobs.example.com/', { get: toHttp })).toEqual({
      ok: false,
      reason: 'not_allowed',
    });

    const loop = vi.fn<Get>(async () => ({
      status: 302,
      location: '/again',
      contentType: '',
      body: '',
    }));
    expect(await fetchJobText('https://jobs.example.com/', { get: loop })).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    expect(loop).toHaveBeenCalledTimes(4);
  });

  it('gives "unreadable" for errors, other content types and pages without text', async () => {
    expect(
      await fetchJobText('https://jobs.example.com/', {
        get: async () => page('{}', 'application/json'),
      }),
    ).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    expect(
      await fetchJobText('https://jobs.example.com/', {
        get: async () => ({ ...page(posting()), status: 404 }),
      }),
    ).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    expect(
      await fetchJobText('https://jobs.example.com/', {
        get: async () => page('<body>Loading…</body>'),
      }),
    ).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    expect(
      await fetchJobText('https://jobs.example.com/', {
        get: async () => {
          throw new Error('ETIMEDOUT');
        },
      }),
    ).toMatchObject({ ok: false, reason: 'unreadable' });
  });
});

describe('cachedJobText', () => {
  it('fetches a readable page once a day, and retries an unreadable one', async () => {
    const fetchPage = vi.fn(async (url: string) =>
      url.endsWith('ok')
        ? { ok: true as const, url, text: 'x' }
        : { ok: false as const, reason: 'unreadable' as const },
    );
    const read = cachedJobText(fetchPage);
    await read('https://a.example/ok');
    await read('https://a.example/ok');
    await read('https://a.example/bad');
    await read('https://a.example/bad');
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([
      'https://a.example/ok',
      'https://a.example/bad',
      'https://a.example/bad',
    ]);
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
    const get = vi.fn<Get>(async () => ({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: linkedInPage(),
    }));
    const out = await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get });
    expect(get.mock.calls.map(([url]) => url.toString())).toEqual([guest]);
    expect(out.ok && out.text).toBe(
      'Senior Full Stack Developer\n\nAcme\n\nGhent, Flanders, Belgium\n\nWe build a real-time monitoring platform for industrial machines with a small team that works directly with the client.\nWhat you bring\n- Five years of TypeScript and React\n- Azure',
    );
    expect(out.ok && out.url).toBe(guest);
  });

  it("gives 'unreadable' when LinkedIn refuses, and 'blocked_site' when it redirects to a login", async () => {
    const refused = vi.fn<Get>(async () => ({ status: 999, contentType: 'text/html', body: '' }));
    expect(
      await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get: refused }),
    ).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    const login = vi.fn<Get>(async () => ({
      status: 302,
      location: 'https://www.linkedin.com/authwall?trk=x',
      contentType: '',
      body: '',
    }));
    expect(
      await fetchJobText('https://www.linkedin.com/jobs/view/4471123622/', { get: login }),
    ).toEqual({
      ok: false,
      reason: 'blocked_site',
    });
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('still refuses other LinkedIn pages', async () => {
    const get = vi.fn<Get>();
    expect(await fetchJobText('https://www.linkedin.com/in/someone', { get })).toEqual({
      ok: false,
      reason: 'blocked_site',
    });
    expect(get).not.toHaveBeenCalled();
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
