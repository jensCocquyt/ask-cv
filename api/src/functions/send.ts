import { EmailClient } from '@azure/communication-email';
import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { readConfig } from '../chat/config';
import { BadRequest } from '../chat/handle';
import { acsMailer, MaybeSent, parseSend, questionMail, type Mailer } from '../chat/send';
import { openTable, tableCounters, type Counters } from '../chat/store';
import { clientIp, hashIp, readVisit } from '../chat/visit';
import { readBody } from './body';

// POST /api/send-question: { visit, question, email } → { sent: true }. Emails Jens the question.

export type Ready = { config: ReturnType<typeof readConfig>; secret: string; counters: Counters; mail: Mailer };
let cached: Promise<Ready> | undefined;

async function build(): Promise<Ready> {
  const config = readConfig();
  const { storage, secret, email } = config;
  if (!storage || !secret || !email.connectionString || !email.sender || !email.to) {
    throw new Error('Set STORAGE_CONNECTION_STRING, CHAT_SECRET, ACS_CONNECTION_STRING, EMAIL_SENDER and EMAIL_TO.');
  }
  const counters = tableCounters(await openTable(storage, 'counters'));
  return { config, secret, counters, mail: acsMailer(new EmailClient(email.connectionString), email.sender, email.to) };
}

function deps(): Promise<Ready> {
  cached ??= build().catch((err) => {
    cached = undefined;
    throw err;
  });
  return cached;
}

export async function send(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const respond = (status: number, jsonBody: unknown) => ({ status, jsonBody, headers: { 'Cache-Control': 'no-store' } });
  if (process.env.CHAT_ENABLED !== 'true') return respond(503, { error: 'The chat is switched off.' });

  const text = await readBody(request, 16_384);
  if (text === null) return respond(413, { error: 'The request is too large.' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return respond(400, { error: 'Send a JSON body.' });
  }

  let ready;
  try {
    // The visit is checked before anything touches storage or the mailer.
    const { secret, visitHours } = readConfig();
    if (!secret) throw new Error('Set CHAT_SECRET.');
    if (!readVisit((body as { visit?: unknown } | null)?.visit, secret, visitHours)) return respond(401, { error: 'Start a visit first (POST /api/visit).' });
    ready = await deps();
  } catch (err) {
    context.error('send-question is not configured', (err as Error).message);
    return respond(500, { error: 'Sending is not available.' });
  }

  const ip = clientIp(request.headers.get('x-forwarded-for'));
  try {
    const [status, json] = await sendQuestion(body, ip, ready, (msg, data) => context.log(msg, data));
    return respond(status, json);
  } catch (err) {
    // Storage trouble while taking the counters.
    context.error('send-question failed', (err as Error).message);
    return respond(500, { error: 'Sending is not available.' });
  }
}

type Count = [partition: string, row: string, max: number];

/** A give-back that fails leaves the counter too high, which is the safe side, so it doesn't stop the others. */
async function giveBack(counters: Counters, taken: Count[]) {
  for (const [partition, row] of taken) await counters.add(partition, row, -1).catch(() => false);
}

/** Visit, input, limits, then the email. Counters taken for a failed send are given back. */
export async function sendQuestion(body: unknown, ip: string | undefined, ready: Ready, log: (msg: string, data: unknown) => void): Promise<[number, unknown]> {
  const { config, secret, counters, mail } = ready;
  const visit = readVisit((body as { visit?: unknown } | null)?.visit, secret, config.visitHours);
  if (!visit) return [401, { error: 'Start a visit first (POST /api/visit).' }];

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
    return [429, { error: i === 0 ? 'Sent enough for one visit.' : 'Sent enough for today.' }];
  }

  try {
    await mail(message);
  } catch (err) {
    // ACS errors can quote the reply-to address, in any form, which is never logged. Anything shaped like an address goes.
    log('sending the question failed', { error: String((err as Error).message).replace(/\S+(@|%40)\S+/gi, '<address>').slice(0, 200) });
    if (!(err instanceof MaybeSent)) await giveBack(counters, taken);
    return [502, { error: 'The question could not be sent.' }];
  }
  // Not the address: it is only for Jens's reply.
  log('question sent', { visit });
  return [200, { sent: true }];
}

app.http('send-question', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'send-question',
  handler: send,
});
