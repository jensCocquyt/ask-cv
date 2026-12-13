import { readConfig } from '../chat/config';
import { issueVisit, verifyTurnstile } from '../chat/visit';
import type { Context } from 'hono';
import { ipOf, type Env } from './middleware';

// POST /api/visit: { turnstile } → { visit, questions }. Runs the bot check once per visit.

export const MAX_VISIT_BYTES = 4096;

type Ready = ReturnType<typeof readConfig> & { secret: string; turnstileSecret: string };

function settings(): Ready {
  const config = readConfig();
  const { secret, turnstileSecret } = config;
  if (!secret || !turnstileSecret) throw new Error('Set CHAT_SECRET and TURNSTILE_SECRET_KEY.');
  return { ...config, secret, turnstileSecret };
}

export async function visit(c: Context<Env>): Promise<Response> {
  const ready = settings();
  const token = (c.get('body') as { turnstile?: unknown } | null)?.turnstile;
  if (typeof token !== 'string' || !token || token.length > 2048) return c.json({ error: 'Send the Turnstile token as "turnstile".' }, 400);
  try {
    if (!(await verifyTurnstile(token, ipOf(c), ready.turnstileSecret))) return c.json({ error: 'The bot check failed.' }, 403);
  } catch (err) {
    c.get('log').error('Turnstile failed', (err as Error).message);
    return c.json({ error: 'The bot check is not available.' }, 502);
  }
  return c.json({ visit: await issueVisit(ready.secret, ready.visitHours), questions: ready.quota.perVisit }, 200);
}
