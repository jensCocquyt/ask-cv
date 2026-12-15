import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { httpConfig } from './config';
import {
  jsonBody,
  maxBytes,
  onError,
  perRequest,
  requireVisit,
  switchedOn,
  type Env,
} from './http/middleware';
import { jsonLog, type Log } from './log';
import { chat, MAX_CHAT_BYTES } from './routes/chat';
import { health } from './routes/health';
import { MAX_VISIT_BYTES, visit } from './routes/visit';

// One Azure Function in production (azure.ts), a plain Node server locally (local.ts).

export function createApp(log: Log = jsonLog, origins = httpConfig().origins) {
  const app = new Hono<Env>();
  app.use(perRequest(log));
  app.onError(onError);
  app.use(
    '/api/*',
    cors({
      origin: (o) => (originAllowed(o, origins) ? o : null),
      allowMethods: ['GET', 'POST'],
      allowHeaders: ['Content-Type'],
      maxAge: 86400,
    }),
  );

  app.get('/api/health', () => health());
  app.post('/api/visit', switchedOn, maxBytes(MAX_VISIT_BYTES), jsonBody, visit);
  app.post('/api/chat', switchedOn, maxBytes(MAX_CHAT_BYTES), jsonBody, requireVisit, chat);

  return app;
}

/** An entry may hold one `*` for a single host label, for the pull request previews. */
export function originAllowed(origin: string, allowed: string[]): boolean {
  return allowed.some((entry) => {
    const parts = entry.split('*');
    if (parts.length === 1) return entry === origin;
    // More than one * isn't supported, so such an entry matches nothing.
    if (parts.length > 2) return false;
    const [before, after] = parts;
    // The length check keeps before and after from overlapping on a short origin.
    if (
      origin.length <= before.length + after.length ||
      !origin.startsWith(before) ||
      !origin.endsWith(after)
    )
      return false;
    return /^[a-z0-9-]+$/i.test(origin.slice(before.length, origin.length - after.length));
  });
}
