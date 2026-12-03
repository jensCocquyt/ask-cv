import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cvContent, headTags } from './cvContent';

const content = JSON.parse(readFileSync('docs/content.json', 'utf8'));

describe('cvContent', () => {
  it('drops draft entries at any depth', () => {
    const cv = cvContent({
      experience: [{ id: 'a', company: 'A' }, { id: 'b', company: 'B', draft: true }],
      identity: { name: 'Jens', intro: { draft: true, text: 'x' } },
    });
    expect(cv.experience).toEqual([{ id: 'a', company: 'A' }]);
    expect(cv.identity).toEqual({ name: 'Jens' });
  });

  it('keeps personal facts, opinions and settings out of the browser bundle', () => {
    const cv = JSON.stringify(cvContent(content));
    for (const assistantOnly of ['Rosalía', 'vinyl', 'accelerator', 'question_retention_days', 'off_limits', 'summary', 'spoken_languages']) {
      expect(cv).not.toContain(assistantOnly);
    }
  });

  it('exposes no contact field beyond email, LinkedIn and GitHub', () => {
    const { contact } = cvContent(content) as { contact: object };
    expect(Object.keys(contact).sort()).toEqual(['call_to_action', 'email', 'github', 'linkedin']);
  });
});

describe('headTags', () => {
  it('fills the description and link preview from the content file, never from text of its own', () => {
    const all = headTags(content);
    expect(all.find((tag) => tag.tag === 'title')?.children).toBe(content.identity.name);
    const tags = all.map((tag) => (tag.attrs ?? {}) as Record<string, string>);
    expect(tags.find((a) => a.name === 'description')?.content).toBe(content.identity.intro);
    expect(tags.find((a) => a.property === 'og:title')?.content).toContain(content.identity.name);
    expect(tags.find((a) => a.property === 'og:description')?.content).toBe(content.identity.intro);
  });

  it('refuses to build tags from a draft intro', () => {
    const identity = { ...content.identity, intro: { draft: true, text: 'x' } };
    expect(() => headTags({ ...content, identity })).toThrow(/identity needs/);
  });
});
