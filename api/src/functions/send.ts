import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { readConfig } from '../chat/config';
import { BadRequest } from '../chat/handle';
import { acsMailer, parseSend, questionMail, type Mailer } from '../chat/send';
import { openTable, tableCounters, type Counters } from '../chat/store';
import { clientIp, hashIp, readVisit } from '../chat/visit';

// POST /api/send-question: { visit, question, email } → { sent: true }. Emails Jens the question.

type Ready = { config: ReturnType<typeof readConfig>; secret: string; counters: Counters; mail: Mailer };
let cached: Promise<Ready> | undefined;

async function build(): Promise<Ready> {
  const config = readConfig();
  const { storage, secret, email } = config;
  if (!storage || !secret || !email.connectionString || !email.sender || !email.to) {
    throw new Error('Set STORAGE_CONNECTION_STRING, CHAT_SECRET, ACS_CONNECTION_STRING, EMAIL_SENDER and EMAIL_TO.');
  }
  const counters = tableCounters(await openTable(storage, 'counters'));
  return { config, secret, counters, mail: acsMailer(email.connectionString, email.sender, email.to) };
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

  let ready;
  try {
    ready = await deps();
  } catch (err) {
    context.error('send-question is not configured', (err as Error).message);
    return respond(500, { error: 'Sending is not available.' });
  }

  const body = await request.json().catch(() => null);
  const visit = readVisit((body as { visit?: unknown } | null)?.visit, ready.secret, ready.config.visitHours);
  if (!visit) return respond(401, { error: 'Start a visit first (POST /api/visit).' });

  let mail;
  try {
    mail = questionMail(parseSend(body, ready.config.limits.messageChars));
  } catch (err) {
    if (err instanceof BadRequest) return respond(400, { error: err.message });
    throw err;
  }

  const ipHash = hashIp(clientIp(request.headers.get('x-forwarded-for')) ?? 'unknown', ready.secret);
  const day = new Date().toISOString().slice(0, 10);
  const { sendsPerVisit, sendsPerIpDay } = ready.config.email;
  if (!(await ready.counters.add('send', visit, 1, sendsPerVisit))) return respond(429, { error: 'Sent enough for one visit.' });
  if (!(await ready.counters.add(`send-${day}`, ipHash, 1, sendsPerIpDay))) {
    await ready.counters.add('send', visit, -1);
    return respond(429, { error: 'Sent enough for today.' });
  }

  try {
    await ready.mail(mail);
  } catch (err) {
    context.error('sending the question failed', (err as Error).message);
    return respond(502, { error: 'The question could not be sent.' });
  }
  // Not the address: it is only for Jens's reply.
  context.log('question sent', { visit });
  return respond(200, { sent: true });
}

app.http('send-question', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'send-question',
  handler: send,
});
