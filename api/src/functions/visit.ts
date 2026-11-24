import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { readConfig } from '../chat/config';
import { readBody } from './body';
import { clientIp, issueVisit, verifyTurnstile } from '../chat/visit';

// POST /api/visit: { turnstile } → { visit, questions }. Runs the bot check once per visit.

export async function visit(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const respond = (status: number, jsonBody: unknown) => ({ status, jsonBody, headers: { 'Cache-Control': 'no-store' } });
  if (process.env.CHAT_ENABLED !== 'true') return respond(503, { error: 'The chat is switched off.' });

  let config;
  try {
    config = readConfig();
    if (!config.secret || !config.turnstileSecret) throw new Error('Set CHAT_SECRET and TURNSTILE_SECRET_KEY.');
  } catch (err) {
    context.error('visit is not configured', (err as Error).message);
    return respond(500, { error: 'The chat is not available.' });
  }

  const text = await request.text();
  if (Buffer.byteLength(text) > 4096) return respond(413, { error: 'The request is too large.' });
  let token: unknown;
  try {
    token = (JSON.parse(text) as { turnstile?: unknown } | null)?.turnstile;
  } catch {
    return respond(400, { error: 'Send a JSON body.' });
  }
  if (typeof token !== 'string' || !token || token.length > 2048) return respond(400, { error: 'Send the Turnstile token as "turnstile".' });

  try {
    if (!(await verifyTurnstile(token, clientIp(request.headers.get('x-forwarded-for')), config.turnstileSecret))) {
      return respond(403, { error: 'The bot check failed.' });
    }
  } catch (err) {
    context.error('Turnstile failed', (err as Error).message);
    return respond(502, { error: 'The bot check is not available.' });
  }
  return respond(200, { visit: issueVisit(config.secret), questions: config.quota.perVisit });
}

app.http('visit', {
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: visit,
});
