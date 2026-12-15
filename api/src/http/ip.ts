import { createHmac } from 'node:crypto';
import type { Context } from 'hono';
import { httpConfig } from '../config';

export function ipOf(c: Context): string | undefined {
  return clientIp(c.req.header('x-forwarded-for') ?? null, httpConfig().clientIpHop);
}

/** The Function App appends the client last, with a port (measured). Earlier entries can be forged. */
export function clientIp(forwardedFor: string | null, fromEnd = 1): string | undefined {
  const hops =
    forwardedFor
      ?.split(',')
      .map((hop) => hop.trim())
      .filter(Boolean) ?? [];

  // A single entry is what the one hop in front saw (run locally).
  const client = hops.at(-fromEnd) ?? hops.at(-1);
  if (!client) return undefined;

  const v6 = client.match(/^\[(.+)\](:\d+)?$/);
  if (v6) return v6[1];

  return /^[\d.]+:\d+$/.test(client) ? client.split(':')[0] : client;
}

/** IP addresses are only stored as a keyed hash. */
export function hashIp(ip: string, secret: string): string {
  return createHmac('sha256', secret).update(`ip:${ip}`).digest('base64url').slice(0, 32);
}
