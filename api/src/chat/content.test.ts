import { describe, expect, it } from 'vitest';
import { compileContent, loadContent } from './content';

const FIXTURE = {
  identity: { name: 'Jens Cocquyt', spoken_languages: ['Dutch', 'English'] },
  experience: [
    {
      id: 'orise',
      company: 'Orise',
      role: 'Full-stack engineer',
      responsibilities: ['Set up the architecture (Nx, NgRx)', 'Built the data flows'],
      stack: ['Angular', '.NET'],
    },
    { id: 'draft-job', draft: true, company: 'Secret', role: 'Nothing yet' },
  ],
  skills: [{ id: 'cloud', area: 'Cloud', skills: ['Azure', '[CI/CD]'], used_at: 'Orise' }],
  personal: [{ id: 'music', topic: 'Music I like', text: 'Mostly jazz.' }],
  opinions: [{ id: 'testing', topic: 'Testing', text: 'Test behaviour, not implementation.' }],
  off_limits: ['money', 'family'],
  settings: { question_retention_days: 30 },
};

describe('compileContent', () => {
  const { passages, offLimits } = compileContent(FIXTURE);
  const byId = Object.fromEntries(passages.map((p) => [p.id, p]));

  it('gives every field or entry an id from its section, entry id and field', () => {
    expect(passages.map((p) => p.id)).toEqual([
      'identity.name',
      'identity.spoken-languages',
      'experience.orise.role',
      'experience.orise.responsibilities',
      'experience.orise.stack',
      'skills.cloud',
      'personal.music',
      'opinions.testing',
    ]);
  });

  it('labels kinds, locations and text', () => {
    expect(byId['experience.orise.stack']).toMatchObject({
      kind: 'cv',
      location: 'Experience · Orise',
      label: 'Stack',
      text: 'Angular, .NET',
    });
    expect(byId['experience.orise.responsibilities'].text).toBe(
      'Set up the architecture (Nx, NgRx); Built the data flows',
    );
    expect(byId['skills.cloud'].text).toBe('Area: Cloud; Skills: Azure, [CI/CD]; Used at: Orise');
    expect(byId['personal.music']).toMatchObject({
      kind: 'personal',
      label: 'Music I like',
      text: 'Mostly jazz.',
    });
    expect(byId['opinions.testing'].kind).toBe('opinion');
  });

  it('leaves out drafts and settings, and reads the off-limits topics', () => {
    expect(passages.some((p) => /Secret|30/.test(p.text))).toBe(false);
    expect(offLimits).toEqual(['money', 'family']);
  });

  it('rejects an entry without an id, and duplicate ids', () => {
    expect(() => compileContent({ personal: [{ text: 'x' }] })).toThrow(/no id/);
    expect(() =>
      compileContent({
        personal: [
          { id: 'a', text: 'x' },
          { id: 'a', text: 'y' },
        ],
      }),
    ).toThrow(/duplicate/);
  });
});

describe('loadContent', () => {
  it('compiles docs/content.json', () => {
    const { passages, offLimits } = loadContent();
    expect(passages.map((p) => p.id)).toContain('experience.orise.stack');
    expect(offLimits.length).toBeGreaterThan(0);
  });

  it('leaves the site-only intro without chat out of the passages', () => {
    const ids = loadContent().passages.map((p) => p.id);
    expect(ids).toContain('identity.intro');
    expect(ids).not.toContain('identity.intro-without-chat');
  });

  it('puts the years in the skill passage and leaves draft skills out', () => {
    const { passages } = loadContent();
    const dotnet = passages.find((p) => p.id === 'skills.backend-dotnet')!;
    expect(dotnet.text).toMatch(/Years: \.NET and C# .*about 10 years/);
    expect(dotnet.text).toContain('Also used: REST APIs');
    expect(passages.map((p) => p.id)).not.toContain('skills.engineering-delivery');
    expect(passages.some((p) => /Scrum/.test(p.text))).toBe(false);
  });
});
