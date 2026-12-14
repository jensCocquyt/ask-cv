import { describe, expect, it } from 'vitest';
import content from '../../docs/content.json';
import { EMAIL, LINKS, PRIVACY, PRIVACY_BEFORE_LINK, PRIVACY_LINK, QUESTIONS_PER_VISIT, RETENTION_DAYS, mailto } from './copy';

describe('chat copy', () => {
  it('matches docs/content.json', () => {
    const { contact, settings } = content;
    expect(EMAIL).toBe(contact.email);
    expect(QUESTIONS_PER_VISIT).toBe(settings.questions_per_visit);
    expect(RETENTION_DAYS).toBe(settings.question_retention_days);
    expect(PRIVACY).toBe(settings.privacy);
    expect(PRIVACY).toBe(`${PRIVACY_BEFORE_LINK}${PRIVACY_LINK}.`);
    expect(PRIVACY).toContain(`kept for ${RETENTION_DAYS} days`);
  });

  it('links exactly the URLs in the published passages and the profiles', () => {
    const texts = [...content.personal, ...content.opinions].filter((p) => !('draft' in p && p.draft)).map((p) => p.text);
    const urls = [...texts.flatMap((t) => t.match(/https:\/\/\S+[\w/]/g) ?? []), content.contact.linkedin, content.contact.github];
    expect([...LINKS].sort()).toEqual([...new Set(urls)].sort());
  });
});

describe('mailto', () => {
  it('keeps a short body whole', () => {
    expect(new URLSearchParams(mailto('S', 'Does he speak Spanish?').split('?')[1]).get('body')).toBe('Does he speak Spanish?');
  });

  it('cuts a long body so the link stays under 1900 characters', () => {
    const link = mailto('A question from your site', 'é😀 '.repeat(700));
    expect(link.length).toBeLessThanOrEqual(1900);
    const body = new URLSearchParams(link.split('?')[1]).get('body') ?? '';
    expect(body.endsWith('…')).toBe(true);
    expect('é😀 '.repeat(700).startsWith(body.slice(0, -1))).toBe(true);
  });
});
