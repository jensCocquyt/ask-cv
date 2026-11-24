import { describe, expect, it, vi } from 'vitest';
import { BadRequest } from './handle';
import type { EmailClient } from '@azure/communication-email';
import { acsMailer, MaybeSent, parseSend, questionMail } from './send';

describe('parseSend', () => {
  it('takes a question and an email address', () => {
    expect(parseSend({ question: ' Rates? ', email: ' a@b.be ' }, 2000)).toEqual({ question: 'Rates?', email: 'a@b.be' });
  });

  it('counts the length after trimming, as the panel does', () => {
    expect(parseSend({ question: ` ${'x'.repeat(2000)} `, email: 'a@b.be' }, 2000).question).toHaveLength(2000);
  });

  it('rejects a missing or long question and a bad address', () => {
    for (const body of [{ email: 'a@b.be' }, { question: 'x'.repeat(2001), email: 'a@b.be' }, { question: 'x', email: 'nope' }, { question: 'x', email: 'a b@c.be' }, { question: 'x', email: 'a"<x>@b.be' }, { question: 'x', email: 'a,b@c.be' }, null]) {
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

describe('acsMailer', () => {
  const mail = { subject: 's', text: 't', replyTo: 'a@b.be' };

  const stall = ({ abortSignal }: { abortSignal: AbortSignal }) => new Promise((_, reject) => abortSignal.addEventListener('abort', () => reject(abortSignal.reason)));

  it('fails as maybe sent when ACS does not answer in time', async () => {
    const client = { beginSend: (_: unknown, options: { abortSignal: AbortSignal }) => stall(options) };
    await expect(acsMailer(client as unknown as Pick<EmailClient, 'beginSend'>, 'from@x.be', 'to@x.be', 20)(mail)).rejects.toBeInstanceOf(MaybeSent);
  });

  it('fails as maybe sent when waiting for delivery times out', async () => {
    const client = { beginSend: async () => ({ pollUntilDone: stall }) };
    await expect(acsMailer(client as unknown as Pick<EmailClient, 'beginSend'>, 'from@x.be', 'to@x.be', 20)(mail)).rejects.toBeInstanceOf(MaybeSent);
  });

  it('sends plain text from the sender to Jens, with the visitor as reply-to', async () => {
    const beginSend = vi.fn(async () => ({ pollUntilDone: async () => ({ status: 'Succeeded' }) }));
    await expect(acsMailer({ beginSend } as unknown as Pick<EmailClient, 'beginSend'>, 'from@x.be', 'to@x.be')(mail)).resolves.toBeUndefined();
    expect(beginSend).toHaveBeenCalledWith(
      { senderAddress: 'from@x.be', recipients: { to: [{ address: 'to@x.be' }] }, replyTo: [{ address: 'a@b.be' }], content: { subject: 's', plainText: 't' } },
      expect.objectContaining({ abortSignal: expect.any(AbortSignal) }),
    );
  });

  it('fails as maybe sent when polling breaks after ACS accepted the email', async () => {
    const client = { beginSend: async () => ({ pollUntilDone: async () => { throw new Error('503'); } }) };
    await expect(acsMailer(client as unknown as Pick<EmailClient, 'beginSend'>, 'from@x.be', 'to@x.be')(mail)).rejects.toBeInstanceOf(MaybeSent);
  });

  it('fails when the send does not succeed', async () => {
    const client = { beginSend: async () => ({ pollUntilDone: async () => ({ status: 'Failed', error: { message: 'bad' } }) }) };
    await expect(acsMailer(client as unknown as Pick<EmailClient, 'beginSend'>, 'from@x.be', 'to@x.be')(mail)).rejects.toThrow('Email Failed: bad');
  });
});
