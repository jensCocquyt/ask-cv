import type { EmailClient } from '@azure/communication-email';
import { BadRequest } from './handle';

// "Send Jens this question" (MIL-28): the visitor's question and email address go to Jens by email,
// with the visitor as reply-to. The address is used for this email only: not logged or stored.

export type Mailer = (mail: { subject: string; text: string; replyTo: string }) => Promise<void>;

/** Azure Communication Services Email. A send that takes longer than timeoutMs fails, so the counters are given back. */
export function acsMailer(client: Pick<EmailClient, 'beginSend'>, sender: string, to: string, timeoutMs = 15_000): Mailer {
  return async ({ subject, text, replyTo }) => {
    const abortSignal = AbortSignal.timeout(timeoutMs);
    const poller = await client.beginSend({
      senderAddress: sender,
      recipients: { to: [{ address: to }] },
      replyTo: [{ address: replyTo }],
      content: { subject, plainText: text },
    }, { abortSignal });
    const result = await poller.pollUntilDone({ abortSignal });
    if (result.status !== 'Succeeded') throw new Error(`Email ${result.status}: ${result.error?.message ?? ''}`);
  };
}

// Deliberately loose: one @, no spaces, a dot in the domain. The reply bounces if it's wrong.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseSend(body: unknown, maxChars: number): { question: string; email: string } {
  const { question, email } = (body ?? {}) as Record<string, unknown>;
  if (typeof question !== 'string' || !question.trim()) throw new BadRequest('"question" must be a non-empty string.');
  if (question.length > maxChars) throw new BadRequest(`"question" is longer than ${maxChars} characters.`);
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
