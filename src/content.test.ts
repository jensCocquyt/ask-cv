import { describe, expect, it } from 'vitest';
import { parseContent } from './content';
import { years } from './Cv';

describe('parseContent', () => {
  it('drops draft entries at any depth', () => {
    const parsed = parseContent(`
experience:
  - { id: a, company: A }
  - { id: b, company: B, draft: true }
identity:
  name: Jens
  portrait: { draft: true, src: x.jpg }
`) as unknown as Record<string, unknown>;
    expect(parsed.experience).toEqual([{ id: 'a', company: 'A' }]);
    expect(parsed.identity).toEqual({ name: 'Jens' });
  });
});

describe('years', () => {
  it('keeps only the years of a period', () => {
    expect(years('February 2024 – now')).toBe('2024 – now');
    expect(years('2010 – 2013')).toBe('2010 – 2013');
    expect(years('April 2018 – October 2018')).toBe('2018');
  });
});
