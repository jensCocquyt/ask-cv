import { app, type HttpHandler, type HttpRequest, type InvocationContext } from '@azure/functions';
import type { Handler } from '../http/endpoint';
import { chat } from '../http/chat';
import { health } from '../http/health';
import { visit } from '../http/visit';

// The same handlers as managed functions on Static Web Apps. Goes away once the container serves the API.

export function adapt(handler: Handler): HttpHandler {
  return async function (req: HttpRequest, context: InvocationContext) {
    const request = new Request(req.url, { method: req.method, headers: req.headers, body: req.body, duplex: 'half' } as RequestInit);
    const res = await handler(request, context);
    return { status: res.status, headers: Object.fromEntries(res.headers), body: res.body ?? undefined };
  };
}

// Without this the whole reply is held back until it is finished.
app.setup({ enableHttpStream: true });

app.http('chat', { methods: ['POST'], authLevel: 'anonymous', handler: adapt(chat) });
app.http('visit', { methods: ['POST'], authLevel: 'anonymous', handler: adapt(visit) });
app.http('health', { methods: ['GET'], authLevel: 'anonymous', handler: async () => health() });
