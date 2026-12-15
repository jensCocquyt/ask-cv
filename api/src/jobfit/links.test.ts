import { describe, expect, it } from 'vitest';
import { isLinkIn, isLinkMessage, visitorLink } from './links';

describe('visitorLink', () => {
  it("falls back to the visitor's one link only on the same host", () => {
    expect(
      visitorLink('Fit? https://a.example/job?id=1%2B2.', 'https://a.example/job?id=1+2'),
    ).toBe('https://a.example/job?id=1%2B2');
    expect(visitorLink('Fit? https://a.example/job', 'https://evil.example/job')).toBeNull();
    expect(
      visitorLink('https://a.example/1 or https://a.example/2', 'https://a.example/3'),
    ).toBeNull();
    // A link the model copied right is used as written, brackets in its path included.
    expect(
      visitorLink('Fit? https://b.example/Engineer_(m/f)', 'https://b.example/Engineer_(m/f)'),
    ).toBe('https://b.example/Engineer_(m/f)');
  });
});

describe('isLinkIn', () => {
  it('matches a link the visitor wrote, with or without the punctuation after it', () => {
    const text =
      'See https://a.example/job?id=1. And https://b.example/Engineer_(m/f)! Not http://c.example/';
    expect(isLinkIn(text, 'https://a.example/job?id=1')).toBe(true);
    expect(isLinkIn(text, 'https://b.example/Engineer_(m/f)')).toBe(true);
    expect(isLinkIn(text, 'https://b.example/Engineer_(m/f')).toBe(true);
    expect(isLinkIn(text, 'https://a.example/job')).toBe(false);
    expect(isLinkIn(text, 'http://c.example/')).toBe(false);
  });

  it('tells a question around a link from a pasted text', () => {
    expect(isLinkMessage(`Would he fit this job? https://a.example/${'x'.repeat(600)}`)).toBe(true);
    expect(isLinkMessage(`${'word '.repeat(120)} https://a.example/`)).toBe(false);
  });
});
