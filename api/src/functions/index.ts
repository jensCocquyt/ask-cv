import { app, type HttpHandler, type HttpRequest } from '@azure/functions';
import { createApp } from '../server';

// The API on Azure Functions (Flex Consumption). One function takes every /api route and hands it to the
// same Hono app that `npm run serve` runs, so routing, CORS and the handlers are shared.

type Fetch = (request: Request) => Response | Promise<Response>;

/** Turns the Functions request into a plain Request and passes the Response back as it is, streamed. */
export function adapt(fetch: Fetch): HttpHandler {
  return async function (req: HttpRequest) {
    const request = new Request(req.url, { method: req.method, headers: req.headers, body: req.body, duplex: 'half' } as RequestInit);
    const res = await fetch(request);
    return { status: res.status, headers: Object.fromEntries(res.headers), body: res.body ?? undefined };
  };
}

// Without this the whole reply is held back until it is finished.
app.setup({ enableHttpStream: true });

const api = createApp();
app.http('api', { route: '{*path}', methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', handler: adapt((request) => api.fetch(request)) });
