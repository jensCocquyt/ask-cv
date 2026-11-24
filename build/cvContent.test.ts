import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cvContent } from './cvContent';

describe('cvContent', () => {
  it('drops draft entries at any depth', () => {
    const cv = cvContent(`
experience:
  - { id: a, company: A }
  - { id: b, company: B, draft: true }
identity:
  name: Jens
  intro: { draft: true, text: x }
`);
    expect(cv.experience).toEqual([{ id: 'a', company: 'A' }]);
    expect(cv.identity).toEqual({ name: 'Jens' });
  });

  it('keeps personal facts, opinions and settings out of the browser bundle', () => {
    const cv = JSON.stringify(cvContent(readFileSync('docs/content.yaml', 'utf8')));
    for (const assistantOnly of ['Rosalía', 'vinyl', 'accelerator', 'question_retention_days', 'off_limits', 'summary', 'spoken_languages']) {
      expect(cv).not.toContain(assistantOnly);
    }
  });

  it('exposes no contact field beyond email, LinkedIn and GitHub', () => {
    const { contact } = cvContent(readFileSync('docs/content.yaml', 'utf8')) as { contact: object };
    expect(Object.keys(contact).sort()).toEqual(['call_to_action', 'email', 'github', 'linkedin']);
  });
});
