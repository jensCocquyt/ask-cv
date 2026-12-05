import { Readable } from 'node:stream';
import { readConfig } from '../chat/config';
import { clientIp, readVisit } from '../chat/visit';
import { readBody } from './body';

// The checks every chat endpoint runs before its own work, in order: kill switch (CHAT_ENABLED),
// body size, JSON, visit token, setup. A broken setup fails loudly with a 500.
// Plain Request in, Response out: the Hono server (src/server.ts) routes to these.

/** A status and a JSON body, or a stream of server-sent events (always a 200). */
export type Reply = [status: number, body: unknown] | Readable;

/** console fits. */
export interface Log {
  log(message: string, ...data: unknown[]): void;
  warn(message: string, ...data: unknown[]): void;
  error(message: string, ...data: unknown[]): void;
}

export interface Call<T> {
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

export type Handler = (request: Request, log: Log) => Promise<Response>;

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Proxies pass text/event-stream through as it is written. Any other type may be held back until the end. */
function eventStream(body: Readable): Response {
  return new Response(Readable.toWeb(body) as unknown as ReadableStream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform' },
  });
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

export function endpoint<T>(spec: Endpoint<T>): Handler {
  return async function (request, log) {
    const startedAt = Date.now();
    const forwardedFor = request.headers.get('x-forwarded-for');
    // LOG_FORWARDED_FOR=true logs the raw header, to check CLIENT_IP_HOP on a new host (works with the chat off). It holds IP addresses, so it stays off otherwise.
    if (process.env.LOG_FORWARDED_FOR === 'true') log.log('x-forwarded-for', forwardedFor);
    // Read on every call, so flipping the setting needs no deploy.
    if (process.env.CHAT_ENABLED !== 'true') return json(503, { error: 'The chat is switched off.' });

    const text = await readBody(request, spec.maxBytes);
    if (text === null) return json(413, { error: 'The request is too large.' });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { error: 'Send a JSON body.' });
    }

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

    const ip = clientIp(forwardedFor, ipHop());
    try {
      const reply = await spec.handle({ body, visit, ip, ready, log, startedAt });
      return reply instanceof Readable ? eventStream(reply) : json(...reply);
    } catch (err) {
      log.error(`${spec.name} failed`, err);
      return json(500, spec.unavailable);
    }
  };
}
