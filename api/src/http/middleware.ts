import type { ErrorHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { httpConfig, requiredConfig } from '../config';
import type { Log } from '../log';
import { readVisit } from '../visit/token';

// Run in this order: kill switch, body size, JSON, visit token.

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

/** Sets the log and arrival time, and keeps every reply out of caches. */
export function perRequest(log: Log) {
  return createMiddleware<Env>(async (c, next) => {
    c.set('log', log);
    c.set('startedAt', Date.now());
    c.header('Cache-Control', 'no-store');
    await next();
  });
}

/** A bad request (HTTPException) gets its own status and message; anything else is logged and a 500. */
export const onError: ErrorHandler<Env> = (err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);

  c.get('log').error(`${c.req.path} failed`, err);
  return c.json({ error: 'The chat is not available.' }, 500);
};

export const switchedOn = createMiddleware<Env>(async (c, next) => {
  const { enabled, logForwardedFor } = httpConfig();
  if (logForwardedFor) c.get('log').log('x-forwarded-for', c.req.header('x-forwarded-for') ?? null);
  if (!enabled) return c.json({ error: 'The chat is switched off.' }, 503);
  await next();
});

export function maxBytes(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: (c) => c.json({ error: 'The request is too large.' }, 413),
  });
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
  const { secret } = requiredConfig('secret');
  const id = await readVisit((c.get('body') as { visit?: unknown } | null)?.visit, secret);
  if (!id) return c.json({ error: 'Start a visit first (POST /api/visit).' }, 401);
  c.set('visit', id);
  await next();
});
