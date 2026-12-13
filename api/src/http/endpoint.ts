import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { readConfig } from '../chat/config';
import { clientIp, readVisit } from '../chat/visit';

// The checks every chat endpoint runs before its own work, in order: kill switch (CHAT_ENABLED),
// body size, JSON, visit token, setup. A broken setup fails loudly with a 500.

/** A status and a JSON body, or a finished Response such as a stream of server-sent events. */
export type Reply = [status: number, body: unknown] | Response;

/** console fits. */
export interface Log {
  log(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

export interface Call<T> {
  c: Context;
  body: unknown;
  /** The visit id. Empty when the endpoint doesn't need a visit. */
  visit: string;
  ip: string | undefined;
  ready: T;
  log: Log;
  /** When the request arrived (ms), before setup. */
  startedAt: number;
}

export interface Endpoint<T> {
  name: string;
  maxBytes: number;
  /** Require a signed visit token as "visit" in the body. It is checked before ready() runs. */
  needsVisit?: boolean;
  /** Settings and clients. Throws when a setting is missing. */
  ready: () => T | Promise<T>;
  /** The body of the 500 when setup or the handler fails. */
  unavailable: unknown;
  handle: (call: Call<T>) => Promise<Reply>;
}

type Checked = { Variables: { startedAt: number; body: unknown } };

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Builds once and keeps the result. A failed build is retried on the next call. */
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

/**
 * Where the client sits in X-Forwarded-For, counted from the end: 1 on the Function App (the default). A missing or
 * invalid setting falls back to 1, since any entry further from the end is whatever the client sent.
 */
export function ipHop(): number {
  const hop = Number(process.env.CLIENT_IP_HOP);
  return Number.isInteger(hop) && hop >= 1 ? hop : 1;
}

function switchedOn(log: Log) {
  return createMiddleware<Checked>(async (c, next) => {
    c.set('startedAt', Date.now());
    // LOG_FORWARDED_FOR=true logs the raw header, to check CLIENT_IP_HOP on a new host (works with the chat off). It holds IP addresses, so it stays off otherwise.
    if (process.env.LOG_FORWARDED_FOR === 'true') log.log('x-forwarded-for', c.req.header('x-forwarded-for') ?? null);
    // Read on every call, so flipping the setting needs no deploy.
    if (process.env.CHAT_ENABLED !== 'true') return json(503, { error: 'The chat is switched off.' });
    await next();
  });
}

const jsonBody = createMiddleware<Checked>(async (c, next) => {
  try {
    c.set('body', JSON.parse(await c.req.text()));
  } catch {
    return json(400, { error: 'Send a JSON body.' });
  }
  await next();
});

function run<T>(spec: Endpoint<T>, log: Log) {
  return createMiddleware<Checked>(async (c) => {
    const body = c.get('body');
    let ready: T;
    let visit = '';
    try {
      if (spec.needsVisit) {
        // The visit is checked before anything touches storage or a model.
        const { secret, visitHours } = readConfig();
        if (!secret) throw new Error('Set CHAT_SECRET.');
        const id = readVisit((body as { visit?: unknown } | null)?.visit, secret, visitHours);
        if (!id) return json(401, { error: 'Start a visit first (POST /api/visit).' });
        visit = id;
      }
      ready = await spec.ready();
    } catch (err) {
      log.error(`${spec.name} is not configured`, (err as Error).message);
      return json(500, spec.unavailable);
    }

    const ip = clientIp(c.req.header('x-forwarded-for') ?? null, ipHop());
    try {
      const reply = await spec.handle({ c, body, visit, ip, ready, log, startedAt: c.get('startedAt') });
      return reply instanceof Response ? reply : json(...reply);
    } catch (err) {
      log.error(`${spec.name} failed`, err);
      return json(500, spec.unavailable);
    }
  });
}

export function endpoint<T>(spec: Endpoint<T>, log: Log): [MiddlewareHandler, MiddlewareHandler, MiddlewareHandler, MiddlewareHandler] {
  return [
    switchedOn(log),
    bodyLimit({ maxSize: spec.maxBytes, onError: () => json(413, { error: 'The request is too large.' }) }),
    jsonBody,
    run(spec, log),
  ];
}
