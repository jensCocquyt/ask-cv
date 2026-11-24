import { EmailClient } from '@azure/communication-email';
import { app } from '@azure/functions';
import { readConfig } from '../chat/config';
import { BadRequest } from '../chat/handle';
import { acsMailer, MaybeSent, parseSend, questionMail, type Mailer } from '../chat/send';
import { openTable, tableCounters, type Counters } from '../chat/store';
import { hashIp } from '../chat/visit';
import { endpoint, once, type Call, type Reply } from './endpoint';

// POST /api/send-question: { visit, question, email } → { sent: true }. Emails Jens the question.

export type Ready = { config: ReturnType<typeof readConfig>; secret: string; counters: Counters; mail: Mailer };

async function build(): Promise<Ready> {
  const config = readConfig();
  const { storage, secret, email } = config;
  if (!storage || !secret || !email.connectionString || !email.sender || !email.to) {
    throw new Error('Set STORAGE_CONNECTION_STRING, CHAT_SECRET, ACS_CONNECTION_STRING, EMAIL_SENDER and EMAIL_TO.');
  }
  const counters = tableCounters(await openTable(storage, 'counters'));
  return { config, secret, counters, mail: acsMailer(new EmailClient(email.connectionString), email.sender, email.to) };
}

type Count = [partition: string, row: string, max: number];

/** A give-back that fails leaves the counter too high, which is the safe side, so it doesn't stop the others. */
async function giveBack(counters: Counters, taken: Count[]) {
  for (const [partition, row] of taken) await counters.add(partition, row, -1).catch(() => false);
}

/** Input, limits, then the email. The visit was checked by endpoint(). Counters taken for a failed send are given back. */
export async function sendQuestion({ body, visit, ip, ready, context }: Call<Ready>): Promise<Reply> {
  const { config, secret, counters, mail } = ready;
  const log = (msg: string, data: unknown) => context.log(msg, data);

  let message;
  try {
    message = questionMail(parseSend(body, config.limits.messageChars));
  } catch (err) {
    if (err instanceof BadRequest) return [400, { error: err.message }];
    throw err;
  }

  // Unlike a question, an email has no per-IP limit to fall back on without an IP, and Azure always sets it.
  if (!ip) {
    log('send refused: no client IP', {});
    return [403, { error: 'Sending is not available.' }];
  }
  const day = new Date().toISOString().slice(0, 10);
  const { sendsPerVisit, sendsPerDay, sendsPerIpDay } = config.email;
  // The shared site-wide count goes last, so a client stopped by its own limits doesn't use it up.
  const taken: Count[] = [['send', visit, sendsPerVisit], [`send-${day}`, hashIp(ip, secret), sendsPerIpDay], [`send-${day}`, 'site', sendsPerDay]];
  for (const [i, [partition, row, max]] of taken.entries()) {
    let ok;
    try {
      ok = await counters.add(partition, row, 1, max);
    } catch (err) {
      await giveBack(counters, taken.slice(0, i));
      throw err;
    }
    if (ok) continue;
    await giveBack(counters, taken.slice(0, i));
    return [429, { error: i === 0 ? 'Send limit reached for this visit.' : 'Send limit reached for today.' }];
  }

  try {
    await mail(message);
  } catch (err) {
    // ACS errors can quote the reply-to address, in any form, which is never logged. Anything shaped like an address goes.
    log('sending the question failed', { error: String((err as Error).message).replace(/\S+(@|%40)\S+/gi, '<address>').slice(0, 200) });
    // ACS may well have sent it: the counters stay taken and the visitor isn't asked to send it again.
    if (err instanceof MaybeSent) return [202, { sent: true, confirmed: false }];
    await giveBack(counters, taken);
    return [502, { error: 'The question could not be sent.' }];
  }
  // Not the address: it is only for Jens's reply.
  log('question sent', { visit });
  return [200, { sent: true }];
}

export const send = endpoint({
  name: 'send-question',
  maxBytes: 16_384,
  needsVisit: true,
  ready: once(build),
  unavailable: { error: 'Sending is not available.' },
  handle: sendQuestion,
});

app.http('send-question', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'send-question',
  handler: send,
});
