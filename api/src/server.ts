import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Log } from './http/endpoint';
import { chat } from './http/chat';
import { health } from './http/health';
import { visit } from './http/visit';

// The API as a plain Node server (Hono), for Azure Container Apps. The handlers are the same ones Azure Functions runs.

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

/** ALLOWED_ORIGINS: the sites that may call the API from the browser, comma-separated. */
export function createApp(log: Log = jsonLog, origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)) {
  const app = new Hono();
  app.use('/api/*', cors({ origin: origins, allowMethods: ['GET', 'POST'], allowHeaders: ['Content-Type'], maxAge: 86400 }));
  app.get('/api/health', () => health());
  app.post('/api/chat', (c) => chat(c.req.raw, log));
  app.post('/api/visit', (c) => visit(c.req.raw, log));
  return app;
}
