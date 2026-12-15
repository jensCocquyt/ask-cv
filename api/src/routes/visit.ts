import type { Context } from 'hono';
import { requiredConfig } from '../config';
import { ipOf } from '../http/ip';
import type { Env } from '../http/middleware';
import { issueVisit } from '../visit/token';
import { verifyTurnstile } from '../visit/turnstile';

// POST /api/visit: { turnstile } → { visit }. Runs the bot check once per visit.

export const MAX_VISIT_BYTES = 4096;

export async function visit(c: Context<Env>): Promise<Response> {
  const config = requiredConfig('secret', 'turnstileSecret');
  const token = (c.get('body') as { turnstile?: unknown } | null)?.turnstile;

  if (typeof token !== 'string' || !token || token.length > 2048)
    return c.json({ error: 'Send the Turnstile token as "turnstile".' }, 400);
  try {
    if (!(await verifyTurnstile(token, ipOf(c), config.turnstileSecret)))
      return c.json({ error: 'The bot check failed.' }, 403);
  } catch (err) {
    c.get('log').error('Turnstile failed', (err as Error).message);
    return c.json({ error: 'The bot check is not available.' }, 502);
  }

  return c.json({ visit: await issueVisit(config.secret, config.visitHours) }, 200);
}
