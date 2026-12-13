import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { chat, MAX_CHAT_BYTES } from './http/chat';
import { health } from './http/health';
import { failed, jsonBody, maxBytes, perRequest, requireVisit, switchedOn, type Env, type Log } from './http/middleware';
import { MAX_VISIT_BYTES, visit } from './http/visit';

// The API as a Hono app: one Azure Function in production (functions/index.ts), a plain Node server locally (main.ts).

/** One JSON line per entry, which Log Analytics splits into fields. */
function line(level: string, message: string, data: unknown[]) {
  const fields = data.map((d) => (d instanceof Error ? { error: d.message, stack: d.stack } : d));
  return JSON.stringify({ level, message, ...(fields.length ? { data: fields.length === 1 ? fields[0] : fields } : {}) });
}
export const jsonLog: Log = {
  log: (message, ...data) => console.log(line('info', message, data)),
  warn: (message, ...data) => console.warn(line('warn', message, data)),
  error: (message, ...data) => console.error(line('error', message, data)),
};

/**
 * Whether a browser origin may call the API. An entry may hold one `*` for a single host label,
 * e.g. https://lemon-bush-0577d5b0f-*.eastus2.3.azurestaticapps.net for the pull request previews.
 */
export function originAllowed(origin: string, allowed: string[]): boolean {
  return allowed.some((entry) => {
    const parts = entry.split('*');
    if (parts.length === 1) return entry === origin;
    // More than one * isn't supported, so such an entry matches nothing.
    if (parts.length > 2) return false;
    const [before, after] = parts;
    // The length check keeps before and after from overlapping on a short origin.
    if (origin.length <= before.length + after.length || !origin.startsWith(before) || !origin.endsWith(after)) return false;
    return /^[a-z0-9-]+$/i.test(origin.slice(before.length, origin.length - after.length));
  });
}

/** ALLOWED_ORIGINS: the sites that may call the API from the browser, comma-separated. */
export function createApp(log: Log = jsonLog, origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)) {
  const app = new Hono<Env>();
  const origin = (requested: string) => (originAllowed(requested, origins) ? requested : null);
  app.use('/api/*', cors({ origin, allowMethods: ['GET', 'POST'], allowHeaders: ['Content-Type'], maxAge: 86400 }));
  app.get('/api/health', () => health());
  app.use('/api/*', perRequest(log));
  app.onError(failed);
  app.post('/api/visit', switchedOn, maxBytes(MAX_VISIT_BYTES), jsonBody, visit);
  app.post('/api/chat', switchedOn, maxBytes(MAX_CHAT_BYTES), jsonBody, requireVisit, chat);
  return app;
}
