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

/** The client IP behind Azure's front end, without the port. */
export function clientIp(forwardedFor: string | null): string | undefined {
  // Azure appends the address it saw; anything before it came from the client and can be forged.
  const last = forwardedFor?.split(',').at(-1)?.trim();
  if (!last) return undefined;
  const v6 = last.match(/^\[(.+)\](:\d+)?$/);
  if (v6) return v6[1];
  return /^[\d.]+:\d+$/.test(last) ? last.split(':')[0] : last;
}

/** IP addresses are only stored as a keyed hash. */
export const hashIp = (ip: string, secret: string) => sign(secret, `ip:${ip}`).slice(0, 32);
