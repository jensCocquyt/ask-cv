import { describe, expect, it } from 'vitest';
import { htmlToText, jobText, linkedInText } from './html';

const description =
  'We build real-time dashboards with React and .NET. You have five years of experience with C# and Azure. '.repeat(
    3,
  );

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

  it('caps the text', () =>
    expect(jobText(`<main>${'word '.repeat(5000)}</main>`).length).toBe(12_000));

  it('reads a hostile page in linear time', () => {
    const size = 1_000_000;
    for (const piece of ['<nav ', '<nav>', '<!--', '<', '<script', '<main>', '&aaaaaaa', '<li>']) {
      const html = `<body>${piece.repeat(size / piece.length)}`;
      const started = performance.now();
      jobText(html);
      expect(performance.now() - started, piece).toBeLessThan(1000);
    }
  });

  it('reads a page down to 500 levels deep, and stops quickly past that', () => {
    expect(htmlToText(`${'<div>'.repeat(499)}<p>Deep</p>`)).toBe('Deep');
    const started = performance.now();
    expect(htmlToText(`<p>Top</p>${'<div>'.repeat(100_000)}Deeper`)).toBe('Top');
    expect(jobText(`<main>${'<div>'.repeat(100_000)}${description}</main>`)).toBe('');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('keeps the text after an element that is never closed', () => {
    expect(htmlToText('<p>One</p><aside><p>Two</p>')).toBe('One\nTwo');
    expect(htmlToText('<nav>Menu</nav><p>Text</p><nav>Jobs')).toBe('Text\nJobs');
  });

  it('keeps the text of a page wrapped in a form, and an article header', () => {
    expect(
      jobText(
        `<body><form><article><header><h1>Developer</h1></header><p>${description}</p></article></form></body>`,
      ),
    ).toMatch(/^Developer\nWe build/);
  });

  it("keeps a '<' that starts no tag", () => {
    expect(htmlToText('<p>Experience < 5 years, C# <-> Java</p>')).toBe(
      'Experience < 5 years, C# <-> Java',
    );
  });

  it('decodes entities', () =>
    expect(htmlToText('R&amp;D &lt;3 caf&#233; &#x1F600;')).toBe('R&D <3 café 😀'));
  it('reads a hostile guest page in linear time', () => {
    const start = performance.now();
    linkedInText(`<div class="show-more-less-html__markup">${'<div>'.repeat(100_000)}</div>`);
    linkedInText(`<div class="show-more-less-html__markup">${'</div>'.repeat(100_000)}`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
