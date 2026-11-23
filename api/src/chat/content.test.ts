import { describe, expect, it } from 'vitest';
import { compileContent, loadContent } from './content';

const FIXTURE = `# Ask Jens — content to supply

Intro note to Jens.

## 1. Identity

- **Name:** Jens Cocquyt
- **Eyebrow:** Senior software engineer · Ghent, Belgium (**confirm**)
- **Portrait:** [PHOTO FILE, or "no photo"]
- **CV last updated:** November 2026
- **Quote:** "Ship it [sic]"

## 2. Experience

Newest first. For each role, fill in every line.

### Orise
- **Role title:** Lead frontend engineer
- **Period:** [MONTH YEAR – MONTH YEAR]
- **Stack:** Angular, TypeScript, Azure
- **Tooling:** Pipelines [CI/CD] on [AWS]
- **Started:** [2023 OR 2024?]
- **Responsibilities:**
  - Set up the front-end architecture
  - [ ... ]
  - Built the real-time data flows
- **About AI (confirm):** Likes to experiment.

### Digipolis (**confirm** the client can be named)
- **Role title:** Frontend engineer

### [PROJECT 2]
- **One line:** Something

## 3. Skills

As shown in the mockups (**confirm** every item):

| Area | Skills | Used at |
|---|---|---|
| Frontend | Angular, TypeScript | Orise |

No skill percentages.

| Area | Skills | Used at |
|---|---|---|
| Cloud | Azure | Orise |
| Backend | .NET | [ROLES] |

## 7. Approved personal facts (assistant only)

1. **Music you care about:** Mostly jazz records.
2. **A concert worth mentioning:** [ ... ]
3. He bakes bread on Sundays.

Used as stand-in copy in the mockups and **not approved**: "He collects records."

## 8. Opinions the assistant may give in your name

- **Testing:** Test behaviour, not implementation.
- [TOPIC]: [ ... ]

## 9. Off limits

Topics the assistant must decline or redirect to you: anything about money (rates, salary, prices) and anything about family; politics

## 10. Settings

- **Questions per visit before the limit message:** 20
`;

describe('compileContent', () => {
  const { passages, offLimits } = compileContent(FIXTURE);
  const ids = passages.map((p) => p.id);

  it('keeps confirmed, filled lines with stable ids', () => {
    expect(ids).toEqual([
      'identity.name',
      'identity.cv-last-updated',
      'identity.quote',
      'experience.orise.role-title',
      'experience.orise.stack',
      'experience.orise.tooling',
      'experience.orise.responsibilities.1',
      'experience.orise.responsibilities.3',
      'skills.cloud',
      'personal.music-you-care-about',
      'personal.he-bakes-bread-on-sundays',
      'opinions.testing',
    ]);
  });

  it('leaves out placeholders and lines marked confirm', () => {
    const all = passages.map((p) => p.text).join(' ');
    expect(all).not.toMatch(/\[(MONTH|ROLES|PROJECT|TOPIC|PHOTO|2023)|\[ \.\.\.|confirm|Ghent|Digipolis|experiment/);
    expect(ids.some((id) => id.startsWith('experience.digipolis'))).toBe(false);
    expect(ids.some((id) => id.includes('project'))).toBe(false);
  });

  it('keeps bracketed acronyms', () => {
    expect(passages.find((p) => p.id === 'experience.orise.tooling')?.text).toBe('Pipelines [CI/CD] on [AWS]');
  });

  it('leaves out a table introduced by a confirm line, and rows with placeholders', () => {
    expect(ids).not.toContain('skills.frontend');
    expect(ids).not.toContain('skills.backend');
    expect(passages.find((p) => p.id === 'skills.cloud')?.text).toBe('Skills: Azure; Used at: Orise');
  });

  it('never turns notes to Jens or settings into passages', () => {
    const all = passages.map((p) => p.text).join(' ');
    expect(all).not.toMatch(/collects records|Newest first|\b20\b/);
  });

  it('labels kinds and locations', () => {
    expect(passages.find((p) => p.id === 'experience.orise.stack')).toMatchObject({
      kind: 'cv',
      location: 'Experience · Orise',
      text: 'Angular, TypeScript, Azure',
    });
    expect(passages.find((p) => p.id === 'experience.orise.responsibilities.3')).toMatchObject({
      label: 'Responsibilities',
      text: 'Built the real-time data flows',
    });
    expect(passages.find((p) => p.id === 'personal.he-bakes-bread-on-sundays')?.kind).toBe('personal');
    expect(passages.find((p) => p.id === 'opinions.testing')?.kind).toBe('opinion');
  });

  it('reads the off-limits topics', () => {
    expect(offLimits).toEqual(['anything about money (rates, salary, prices) and anything about family', 'politics']);
  });
});

describe('loadContent', () => {
  it('compiles the real CONTENT.md, which today has only the name confirmed', () => {
    const { passages } = loadContent();
    expect(passages.map((p) => p.id)).toContain('identity.name');
    expect(passages.every((p) => !/\[|confirm/i.test(p.text))).toBe(true);
  });
});
