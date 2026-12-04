import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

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

/** "<visit id>.<issued, epoch seconds>.<signature>" */
export function issueVisit(secret: string, now = Date.now()): string {
  const data = `${randomUUID()}.${Math.floor(now / 1000)}`;
  return `${data}.${sign(secret, data)}`;
}

/** Returns the visit id, or null when the token is forged or expired. */
export function readVisit(token: unknown, secret: string, maxHours: number, now = Date.now()): string | null {
  if (typeof token !== 'string') return null;
  const [id, issued, mac] = token.split('.');
  if (!id || !issued || !mac) return null;
  const expected = Buffer.from(sign(secret, `${id}.${issued}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const age = now / 1000 - Number(issued);
  return age >= 0 && age <= maxHours * 3600 ? id : null;
}

/**
 * The client IP, without the port. Behind Static Web Apps (measured on a preview, 2026-12-03) the header is
 * "<client>:<port>, <Azure's own proxy>:<port>", so fromEnd is 2. Container Apps should append the client last, so 1
 * (not yet measured: check with LOG_FORWARDED_FOR, see the README).
 * Anything before that came from the client and can be forged.
 */
export function clientIp(forwardedFor: string | null, fromEnd = 2): string | undefined {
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
