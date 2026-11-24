import { app } from '@azure/functions';
import { readConfig } from '../chat/config';
import { issueVisit, verifyTurnstile } from '../chat/visit';
import { endpoint, type Call, type Reply } from './endpoint';

// POST /api/visit: { turnstile } → { visit, questions }. Runs the bot check once per visit.

type Ready = ReturnType<typeof readConfig> & { secret: string; turnstileSecret: string };

function settings(): Ready {
  const config = readConfig();
  const { secret, turnstileSecret } = config;
  if (!secret || !turnstileSecret) throw new Error('Set CHAT_SECRET and TURNSTILE_SECRET_KEY.');
  return { ...config, secret, turnstileSecret };
}

async function start({ body, ip, ready, context }: Call<Ready>): Promise<Reply> {
  const token = (body as { turnstile?: unknown } | null)?.turnstile;
  if (typeof token !== 'string' || !token || token.length > 2048) return [400, { error: 'Send the Turnstile token as "turnstile".' }];
  try {
    if (!(await verifyTurnstile(token, ip, ready.turnstileSecret))) return [403, { error: 'The bot check failed.' }];
  } catch (err) {
    context.error('Turnstile failed', (err as Error).message);
    return [502, { error: 'The bot check is not available.' }];
  }
  return [200, { visit: issueVisit(ready.secret), questions: ready.quota.perVisit }];
}

export const visit = endpoint({
  name: 'visit',
  maxBytes: 4096,
  ready: settings,
  unavailable: { error: 'The chat is not available.' },
  handle: start,
});

app.http('visit', {
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: visit,
});
