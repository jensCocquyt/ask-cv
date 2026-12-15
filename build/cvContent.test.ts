import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cvContent, headTags } from './cvContent';

const content = JSON.parse(readFileSync('docs/content.json', 'utf8'));

describe('cvContent', () => {
  it('drops draft entries at any depth', () => {
    const cv = cvContent({
      experience: [
        { id: 'a', company: 'A' },
        { id: 'b', company: 'B', draft: true },
      ],
      identity: { name: 'Jens', intro: { draft: true, text: 'x' } },
    });
    expect(cv.experience).toEqual([{ id: 'a', company: 'A' }]);
    expect(cv.identity).toEqual({ name: 'Jens' });
  });

  it('keeps personal facts, opinions and settings out of the browser bundle', () => {
    const cv = JSON.stringify(cvContent(content));
    for (const assistantOnly of ['Rosalía', 'vinyl', 'accelerator', 'question_retention_days', 'off_limits', 'summary']) {
      expect(cv).not.toContain(assistantOnly);
    }
  });

  it('keeps skill years and assistant-only skills out of the browser bundle', () => {
    const { skills } = cvContent(content) as { skills: object[] };
    for (const entry of skills) expect(entry).not.toHaveProperty('years');
    const cv = JSON.stringify(cvContent(content));
    for (const assistantOnly of ['also_used', 'REST APIs', 'about 10 years', 'Docker Compose', 'not an expert'])
      expect(cv).not.toContain(assistantOnly);
  });

  it('ships the spoken languages for the Languages section', () => {
    const { identity } = cvContent(content) as { identity: { spoken_languages: string[] } };
    expect(identity.spoken_languages).toEqual(content.identity.spoken_languages);
  });

  it('keeps the right to work for the assistant only', () => {
    const { identity } = cvContent(content) as { identity: object };
    expect(identity).not.toHaveProperty('right_to_work');
  });

  it('swaps the intro for intro_without_chat when the chat is off, and ships only one', () => {
    const on = cvContent(content) as { identity: Record<string, unknown> };
    const off = cvContent(content, false) as { identity: Record<string, unknown> };
    expect(on.identity.intro).toBe(content.identity.intro);
    expect(off.identity.intro).toBe(content.identity.intro_without_chat);
    expect(on.identity).not.toHaveProperty('intro_without_chat');
    expect(off.identity).not.toHaveProperty('intro_without_chat');
  });

  it('keeps both intros the same up to the last sentence', () => {
    const opening = (intro: string) => intro.slice(0, intro.lastIndexOf('. ') + 1);
    expect(opening(content.identity.intro_without_chat)).toBe(opening(content.identity.intro));
    expect(content.identity.intro_without_chat).not.toBe(content.identity.intro);
  });

  it('exposes no contact field beyond email, LinkedIn and GitHub', () => {
    const { contact } = cvContent(content) as { contact: object };
    expect(Object.keys(contact).sort()).toEqual(['call_to_action', 'email', 'github', 'linkedin']);
  });
});

describe('headTags', () => {
  it('fills the description and link preview from the content file, never from text of its own', () => {
    const all = headTags(content);
    expect(all.find((tag) => tag.tag === 'title')?.children).toBe(`${content.identity.name}, ${content.identity.eyebrow}`);
    const tags = all.map((tag) => (tag.attrs ?? {}) as Record<string, string>);
    expect(tags.find((a) => a.name === 'description')?.content).toBe(content.identity.intro);
    expect(tags.find((a) => a.property === 'og:title')?.content).toContain(content.identity.name);
    expect(tags.find((a) => a.property === 'og:description')?.content).toBe(content.identity.intro);
  });

  it('adds the canonical link and preview image only when the site address is known', () => {
    const find = (tags: ReturnType<typeof headTags>, key: string) =>
      tags.find((t) => t.attrs?.property === key || t.attrs?.rel === key)?.attrs;
    expect(find(headTags(content), 'og:image')).toBeUndefined();
    const card = (tags: ReturnType<typeof headTags>) => tags.find((t) => t.attrs?.name === 'twitter:card')?.attrs?.content;
    expect(card(headTags(content))).toBe('summary');
    expect(card(headTags(content, 'https://example.org'))).toBe('summary_large_image');
    const tags = headTags(content, 'https://example.org');
    expect(find(tags, 'og:image')?.content).toBe('https://example.org/og-card.png');
    expect(find(tags, 'og:image:width')?.content).toBe('1200');
    expect(find(tags, 'og:image:height')?.content).toBe('630');
    expect(find(tags, 'og:image:alt')?.content).toContain(content.identity.name);
    expect(find(tags, 'og:url')?.content).toBe('https://example.org/');
    expect(find(tags, 'canonical')?.href).toBe('https://example.org/');
  });

  it('describes Jens as a schema.org Person, from the content file', () => {
    const script = headTags(content, 'https://example.org').find((t) => t.tag === 'script');
    expect(script?.attrs).toEqual({ type: 'application/ld+json' });
    const [jobTitle, place] = content.identity.eyebrow.split(' · ');
    expect(JSON.parse(script!.children as string)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: content.identity.name,
      jobTitle,
      address: { '@type': 'PostalAddress', addressLocality: place },
      url: 'https://example.org/',
      sameAs: [content.contact.linkedin, content.contact.github],
    });
  });

  it('leaves the address out of the Person data when the eyebrow names no place', () => {
    const identity = { ...content.identity, eyebrow: 'Full-stack engineer' };
    const script = headTags({ ...content, identity }).find((t) => t.tag === 'script');
    const person = JSON.parse(script!.children as string);
    expect(person.jobTitle).toBe('Full-stack engineer');
    expect(person).not.toHaveProperty('address');
  });

  it('keeps content text from closing the Person data script', () => {
    const identity = { ...content.identity, name: 'Jens</script><script>alert(1)</script>' };
    const script = headTags({ ...content, identity }).find((t) => t.tag === 'script');
    expect(script!.children).not.toContain('</script');
    expect(JSON.parse(script!.children as string).name).toBe(identity.name);
  });

  it('describes the page with the intro that is shown', () => {
    const description = (tags: ReturnType<typeof headTags>) => tags.find((t) => t.attrs?.name === 'description')?.attrs?.content;
    expect(description(headTags(content, undefined, false))).toBe(content.identity.intro_without_chat);
  });

  it('refuses to build tags from a draft intro', () => {
    const identity = { ...content.identity, intro: { draft: true, text: 'x' } };
    expect(() => headTags({ ...content, identity })).toThrow(/identity needs/);
  });
});
