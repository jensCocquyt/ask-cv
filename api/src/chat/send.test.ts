import { describe, expect, it } from 'vitest';
import { BadRequest } from './handle';
import { parseSend, questionMail } from './send';

describe('parseSend', () => {
  it('takes a question and an email address', () => {
    expect(parseSend({ question: ' Rates? ', email: ' a@b.be ' }, 2000)).toEqual({ question: 'Rates?', email: 'a@b.be' });
  });

  it('rejects a missing or long question and a bad address', () => {
    for (const body of [{ email: 'a@b.be' }, { question: 'x'.repeat(2001), email: 'a@b.be' }, { question: 'x', email: 'nope' }, { question: 'x', email: 'a b@c.be' }, null]) {
      expect(() => parseSend(body, 2000)).toThrow(BadRequest);
    }
  });
});

describe('questionMail', () => {
  it('sets the visitor as reply-to', () => {
    const mail = questionMail({ question: 'Rates?', email: 'a@b.be' });
    expect(mail.replyTo).toBe('a@b.be');
    expect(mail.text).toContain('Rates?');
  });
});
