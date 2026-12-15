import { app, type HttpHandler, type HttpRequest } from '@azure/functions';
import { createApp } from './app';

// One function takes every /api route and hands it to the Hono app that `npm run serve` runs.

type Fetch = (request: Request) => Response | Promise<Response>;

export function adapt(fetch: Fetch): HttpHandler {
  return async function (req: HttpRequest) {
    const request = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      duplex: 'half',
    } as RequestInit);
    const res = await fetch(request);
    return {
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: res.body ?? undefined,
    };
  };
}

// Without this the whole reply is held back until it is finished.
app.setup({ enableHttpStream: true });

const api = createApp();
app.http('api', {
  route: '{*path}',
  methods: ['GET', 'POST', 'OPTIONS'],
  authLevel: 'anonymous',
  handler: adapt((request) => api.fetch(request)),
});
