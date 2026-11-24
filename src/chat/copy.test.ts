import { describe, expect, it } from 'vitest';
import content from '../../docs/content.json';
import { EMAIL, PRIVACY, QUESTIONS_PER_VISIT, RETENTION_DAYS } from './copy';

describe('chat copy', () => {
  it('matches docs/content.json', () => {
    const { contact, settings } = content;
    expect(EMAIL).toBe(contact.email);
    expect(QUESTIONS_PER_VISIT).toBe(settings.questions_per_visit);
    expect(RETENTION_DAYS).toBe(settings.question_retention_days);
    expect(PRIVACY).toBe(settings.privacy);
  });
});
