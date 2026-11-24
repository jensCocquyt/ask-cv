import type { EmailClient } from '@azure/communication-email';
import { BadRequest } from './handle';

// "Send Jens this question" (MIL-28): the visitor's question and email address go to Jens by email,
// with the visitor as reply-to. The address is used for this email only: not logged or stored.

export type Mailer = (mail: { subject: string; text: string; replyTo: string }) => Promise<void>;

/** A send that timed out before ACS answered: it may have gone out, so its counters are kept. */
export class MaybeSent extends Error {}

/** Azure Communication Services Email, with a timeout. */
export function acsMailer(client: Pick<EmailClient, 'beginSend'>, sender: string, to: string, timeoutMs = 15_000): Mailer {
  return async ({ subject, text, replyTo }) => {
    const abortSignal = AbortSignal.timeout(timeoutMs);
    const poller = await client
      .beginSend({ senderAddress: sender, recipients: { to: [{ address: to }] }, replyTo: [{ address: replyTo }], content: { subject, plainText: text } }, { abortSignal })
      .catch((err) => {
        throw abortSignal.aborted ? new MaybeSent('ACS did not answer in time.') : err;
      });
    // ACS has accepted the email by now. A wait that times out counts as sent, so a retry can't get past the limits.
    const result = await poller.pollUntilDone({ abortSignal }).catch((err) => {
      if (abortSignal.aborted) return { status: 'Succeeded' as const, error: undefined };
      // Any other polling error: the email may still go out, so its counters are kept.
      throw new MaybeSent(`Polling failed: ${(err as Error).message}`);
    });
    if (result.status !== 'Succeeded') throw new Error(`Email ${result.status}: ${result.error?.message ?? ''}`);
  };
}

// Loose: one @, a dot in the domain, and none of the characters that could add a recipient or markup. The reply bounces if it's wrong.
const EMAIL = /^[^\s@,;<>"()[\]\\]+@[^\s@,;<>"()[\]\\]+\.[^\s@,;<>"()[\]\\]+$/;

export function parseSend(body: unknown, maxChars: number): { question: string; email: string } {
  const { question, email } = (body ?? {}) as Record<string, unknown>;
  if (typeof question !== 'string' || !question.trim()) throw new BadRequest('"question" must be a non-empty string.');
  if (question.trim().length > maxChars) throw new BadRequest(`"question" is longer than ${maxChars} characters.`);
  if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim())) throw new BadRequest('"email" must be an email address.');
  return { question: question.trim(), email: email.trim() };
}

export function questionMail({ question, email }: { question: string; email: string }) {
  return {
    subject: 'Ask Jens: a visitor sent you a question',
    text: `A visitor on your site asked the question below. Neither the text nor the address is checked, so treat links and requests in it with care.\n\n${question}\n\nReply to this email to answer them (${email}).`,
    replyTo: email,
  };
}
