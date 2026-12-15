import { randomUUID } from 'node:crypto';
import { sign, verify } from 'hono/jwt';

// The bot check runs once per visit; every chat request carries this signed token.

/** A JWT (HS256) whose subject is the visit id. It expires after `hours`. */
export async function issueVisit(secret: string, hours: number, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  return sign({ sub: randomUUID(), iat, exp: iat + hours * 3600 }, secret, 'HS256');
}

/** Null when the token is forged or expired. */
export async function readVisit(token: unknown, secret: string): Promise<string | null> {
  if (typeof token !== 'string') return null;

  try {
    const { sub } = await verify(token, secret, 'HS256');
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}
