import { createHmac, randomUUID } from 'node:crypto';
import { sign as jwtSign, verify } from 'hono/jwt';

// A visit starts with one Cloudflare Turnstile check (POST /api/visit). The visitor then gets a signed
// visit token, which every chat request carries, so the bot check runs once per visit.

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

/** Returns the visit id, or null when the token is forged or expired. */
export async function readVisit(token: unknown, secret: string): Promise<string | null> {
  if (typeof token !== 'string') return null;
  try {
    const { sub } = await verify(token, secret, 'HS256');
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

/**
 * The client IP, without the port. The Function App (Flex Consumption) appends the client last, with a port
 * (measured 2026-12-04), so fromEnd is 1. Anything before that came from the client and can be forged.
 */
export function clientIp(forwardedFor: string | null, fromEnd = 1): string | undefined {
  const hops = forwardedFor?.split(',').map((hop) => hop.trim()).filter(Boolean) ?? [];
  // Earlier entries are whatever the client sent. A single entry is what the one hop in front of us saw (run locally).
  const client = hops.at(-fromEnd) ?? hops.at(-1);
  if (!client) return undefined;
  const v6 = client.match(/^\[(.+)\](:\d+)?$/);
  if (v6) return v6[1];
  return /^[\d.]+:\d+$/.test(client) ? client.split(':')[0] : client;
}

/** IP addresses are only stored as a keyed hash. */
export const hashIp = (ip: string, secret: string) => sign(secret, `ip:${ip}`).slice(0, 32);
