import { readConfig } from '../chat/config';
import { issueVisit, verifyTurnstile } from '../chat/visit';
import type { Call, Endpoint, Reply } from './endpoint';

// POST /api/visit: { turnstile } → { visit, questions }. Runs the bot check once per visit.

type Ready = ReturnType<typeof readConfig> & { secret: string; turnstileSecret: string };

function settings(): Ready {
  const config = readConfig();
  const { secret, turnstileSecret } = config;
  if (!secret || !turnstileSecret) throw new Error('Set CHAT_SECRET and TURNSTILE_SECRET_KEY.');
  return { ...config, secret, turnstileSecret };
}

async function start({ body, ip, ready, log }: Call<Ready>): Promise<Reply> {
  const token = (body as { turnstile?: unknown } | null)?.turnstile;
  if (typeof token !== 'string' || !token || token.length > 2048) return [400, { error: 'Send the Turnstile token as "turnstile".' }];
  try {
    if (!(await verifyTurnstile(token, ip, ready.turnstileSecret))) return [403, { error: 'The bot check failed.' }];
  } catch (err) {
    log.error('Turnstile failed', (err as Error).message);
    return [502, { error: 'The bot check is not available.' }];
  }
  return [200, { visit: await issueVisit(ready.secret, ready.visitHours), questions: ready.quota.perVisit }];
}

export const visit: Endpoint<Ready> = {
  name: 'visit',
  maxBytes: 4096,
  ready: settings,
  unavailable: { error: 'The chat is not available.' },
  handle: start,
};
