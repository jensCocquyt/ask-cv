import type { Context, ErrorHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { readConfig } from '../chat/config';
import { clientIp, readVisit } from '../chat/visit';

// In order: kill switch, body size, JSON, visit token. A thrown error ends in app.onError as a loud 500.

export interface Log {
  log(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

export type Env = {
  Variables: {
    log: Log;
    /** When the request arrived (ms). */
    startedAt: number;
    body: unknown;
    /** The visit id, set by requireVisit. */
    visit: string;
  };
};

/** A failed build is retried on the next call. */
export function once<T>(build: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return function () {
    cached ??= build().catch((err) => {
      cached = undefined;
      throw err;
    });
    return cached;
  };
}

/** Counted from the end of X-Forwarded-For. Falls back to 1: entries further back are whatever the client sent. */
export function ipHop(): number {
  const hop = Number(process.env.CLIENT_IP_HOP);
  return Number.isInteger(hop) && hop >= 1 ? hop : 1;
}

export function ipOf(c: Context): string | undefined {
  return clientIp(c.req.header('x-forwarded-for') ?? null, ipHop());
}

/** Sets the log and arrival time, and keeps every reply out of caches. */
export function perRequest(log: Log) {
  return createMiddleware<Env>(async (c, next) => {
    c.set('log', log);
    c.set('startedAt', Date.now());
    c.header('Cache-Control', 'no-store');
    await next();
  });
}

export const failed: ErrorHandler<Env> = (err, c) => {
  c.get('log').error(`${c.req.path} failed`, err);
  return c.json({ error: 'The chat is not available.' }, 500);
};

export const switchedOn = createMiddleware<Env>(async (c, next) => {
  // To check CLIENT_IP_HOP on a new host. It logs IP addresses, so it stays off otherwise.
  if (process.env.LOG_FORWARDED_FOR === 'true') c.get('log').log('x-forwarded-for', c.req.header('x-forwarded-for') ?? null);
  if (process.env.CHAT_ENABLED !== 'true') return c.json({ error: 'The chat is switched off.' }, 503);
  await next();
});

export function maxBytes(maxSize: number) {
  return bodyLimit({ maxSize, onError: (c) => c.json({ error: 'The request is too large.' }, 413) });
}

// Not hono's json validator: it needs application/json, and the site sends text/plain to skip the CORS preflight.
export const jsonBody = createMiddleware<Env>(async (c, next) => {
  try {
    c.set('body', JSON.parse(await c.req.text()));
  } catch {
    return c.json({ error: 'Send a JSON body.' }, 400);
  }
  await next();
});

/** Runs before anything touches storage or a model. */
export const requireVisit = createMiddleware<Env>(async (c, next) => {
  const { secret } = readConfig();
  if (!secret) throw new Error('Set CHAT_SECRET.');
  const id = await readVisit((c.get('body') as { visit?: unknown } | null)?.visit, secret);
  if (!id) return c.json({ error: 'Start a visit first (POST /api/visit).' }, 401);
  c.set('visit', id);
  await next();
});
