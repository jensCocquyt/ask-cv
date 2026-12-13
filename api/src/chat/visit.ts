import { createHmac, randomUUID } from 'node:crypto';
import { sign as jwtSign, verify } from 'hono/jwt';

// The bot check runs once per visit; every chat request carries the signed token.

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function verifyTurnstile(token: string, ip: string | undefined, secret: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set('remoteip', ip);
  const res = await fetchFn(SITEVERIFY, { method: 'POST', body: form, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Turnstile returned HTTP ${res.status}.`);
  return ((await res.json()) as { success?: unknown }).success === true;
}

const sign = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');

/** A signed JWT (HS256) whose subject is the visit id. It expires after `hours`. */
export async function issueVisit(secret: string, hours: number, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  return jwtSign({ sub: randomUUID(), iat, exp: iat + hours * 3600 }, secret, 'HS256');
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

/** The Function App appends the client last, with a port (measured 2026-12-04). Earlier entries can be forged. */
export function clientIp(forwardedFor: string | null, fromEnd = 1): string | undefined {
  const hops = forwardedFor?.split(',').map((hop) => hop.trim()).filter(Boolean) ?? [];
  // A single entry is what the one hop in front saw (run locally).
  const client = hops.at(-fromEnd) ?? hops.at(-1);
  if (!client) return undefined;
  const v6 = client.match(/^\[(.+)\](:\d+)?$/);
  if (v6) return v6[1];
  return /^[\d.]+:\d+$/.test(client) ? client.split(':')[0] : client;
}

/** IP addresses are only stored as a keyed hash. */
export const hashIp = (ip: string, secret: string) => sign(secret, `ip:${ip}`).slice(0, 32);
