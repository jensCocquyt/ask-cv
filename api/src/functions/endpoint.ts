import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { readConfig } from '../chat/config';
import { clientIp, readVisit } from '../chat/visit';
import { readBody } from './body';
import { Readable } from 'node:stream';

// The checks every chat endpoint runs before its own work, in order: kill switch (CHAT_ENABLED),
// body size, JSON, visit token, setup. A broken setup fails loudly with a 500.

/** A status and a JSON body, or a stream of server-sent events (always a 200). */
export type Reply = [status: number, body: unknown] | Readable;

export interface Call<T> {
  body: unknown;
  /** The visit id. Empty when the endpoint doesn't need a visit. */
  visit: string;
  ip: string | undefined;
  ready: T;
  context: InvocationContext;
  /** When the function started on this request (ms), before setup. */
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

export function json(status: number, jsonBody: unknown): HttpResponseInit {
  return { status, jsonBody, headers: { 'Cache-Control': 'no-store' } };
}

/** Static Web Apps passes text/event-stream through as it is written. Any other type is held back until the end. */
function eventStream(body: Readable): HttpResponseInit {
  return { status: 200, body, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform' } };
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

export function endpoint<T>(spec: Endpoint<T>) {
  return async function (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
    const startedAt = Date.now();
    // Read on every call, so flipping the app setting needs no deploy.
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
        // The visit is checked before anything touches storage, a model or the mailer.
        const { secret, visitHours } = readConfig();
        if (!secret) throw new Error('Set CHAT_SECRET.');
        const id = readVisit((body as { visit?: unknown } | null)?.visit, secret, visitHours);
        if (!id) return json(401, { error: 'Start a visit first (POST /api/visit).' });
        visit = id;
      }
      ready = await spec.ready();
    } catch (err) {
      context.error(`${spec.name} is not configured`, (err as Error).message);
      return json(500, spec.unavailable);
    }

    const ip = clientIp(request.headers.get('x-forwarded-for'));
    try {
      const reply = await spec.handle({ body, visit, ip, ready, context, startedAt });
      return reply instanceof Readable ? eventStream(reply) : json(...reply);
    } catch (err) {
      context.error(`${spec.name} failed`, err);
      return json(500, spec.unavailable);
    }
  };
}
